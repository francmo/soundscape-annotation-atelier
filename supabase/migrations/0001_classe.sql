-- Classe d'ascolto condivisa per il Soundscape Annotation Atelier.
-- Un docente crea una classe su un brano (identificato dall'impronta SHA-256
-- dell'audio, che resta sui dispositivi); gli studenti entrano con un codice e un
-- soprannome; le annotazioni di ciascuno arrivano agli altri in tempo reale.
-- In Supabase vanno titolo e codice della classe, impronta dell'audio, identificativi
-- anonimi, soprannomi, annotazioni con le note e date; l'audio resta sui dispositivi. Tutti gli accessi
-- passano da utenti anonimi di Supabase Auth (ruolo authenticated) e dalle politiche RLS.

-- Tabelle -------------------------------------------------------------------

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  title text not null check (char_length(title) between 1 and 120),
  audio_sha256 text not null check (audio_sha256 ~ '^[0-9a-f]{64}$'),
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create table public.members (
  class_id uuid not null references public.classes (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 24),
  joined_at timestamptz not null default now(),
  primary key (class_id, user_id)
);

-- L'id è derivato nel client con uuid v5 da autore e id locale dell'annotazione (serverIdOf in
-- src/lib/classeDiff.ts), così due autori con lo stesso id locale scrivono su righe distinte;
-- la chiave è la coppia (classe, id), così le modifiche locali aggiornano la stessa riga e la
-- stessa annotazione può stare in due classi senza passare dall'una all'altra. La cancellazione è logica (deleted_at), così viaggia come
-- UPDATE e passa dal filtro per classe e dalle politiche RLS di chi ascolta. Realtime non
-- applica le politiche RLS agli eventi DELETE e ne porta in old la sola chiave primaria
-- (documentazione di Postgres Changes); il client ascolta i DELETE solo su members, dove la
-- chiave contiene la classe, e accetta l'uscita solo se old.class_id è la propria classe.
create table public.annotations (
  id uuid not null,
  class_id uuid not null references public.classes (id) on delete cascade,
  author uuid not null default auth.uid() references auth.users (id) on delete cascade,
  start_sec double precision not null check (start_sec >= 0),
  end_sec double precision not null check (end_sec >= start_sec),
  taxonomy text not null check (char_length(taxonomy) between 1 and 32),
  term_id text not null check (char_length(term_id) between 1 and 120),
  term_label text not null check (char_length(term_label) between 1 and 160),
  note text not null default '' check (char_length(note) <= 1000),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (class_id, id)
);
create index members_user_id_idx on public.members (user_id);

-- Funzioni d'appoggio ---------------------------------------------------------

-- Vero se chi chiama è il docente o un partecipante della classe. security definer,
-- così le politiche delle tre tabelle non si richiamano a vicenda.
create or replace function public.is_class_participant(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.classes k
    where k.id = p_class_id and k.owner = (select auth.uid())
  ) or exists (
    select 1 from public.members m
    where m.class_id = p_class_id and m.user_id = (select auth.uid())
  );
$$;

-- Crea la classe con un codice casuale di sei caratteri, senza lettere e cifre che si
-- confondono (I, O, 0, 1), e iscrive il docente col suo soprannome.
create or replace function public.create_class(p_title text, p_audio_sha256 text, p_nickname text)
returns table (class_id uuid, code text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  alfabeto constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  candidato text;
  nuovo uuid;
  tentativo int;
  i int;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  for tentativo in 1..8 loop
    candidato := '';
    for i in 1..6 loop
      candidato := candidato || substr(alfabeto, 1 + (get_byte(extensions.gen_random_bytes(1), 0) % 32), 1);
    end loop;
    begin
      insert into public.classes (code, title, audio_sha256)
      values (candidato, trim(p_title), lower(p_audio_sha256))
      returning id into nuovo;
      insert into public.members (class_id, nickname) values (nuovo, left(trim(p_nickname), 24));
      return query select nuovo, candidato;
      return;
    exception when unique_violation then
      -- codice già usato, si riprova
    end;
  end loop;
  raise exception 'could not generate a class code';
end;
$$;

-- Ingresso con codice, soprannome e impronta dell'audio aperto dallo studente.
-- security definer perché lo studente non può ancora leggere la classe; chi apre un
-- audio diverso resta fuori e non vede le annotazioni.
create or replace function public.join_class(p_code text, p_nickname text, p_audio_sha256 text)
returns table (class_id uuid, title text, audio_sha256 text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  k public.classes%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  -- Il blocco condiviso sulla riga della classe aspetta una chiusura in corso, e la chiusura
  -- aspetta la fine di questo ingresso, così nessuno entra in una classe appena chiusa.
  select * into k from public.classes c
  where c.code = upper(trim(p_code)) and c.closed_at is null
  for share;
  if not found then
    raise exception 'class not found or closed' using errcode = 'P0002';
  end if;
  if p_audio_sha256 is null or k.audio_sha256 is distinct from lower(trim(p_audio_sha256)) then
    raise exception 'audio does not match this class' using errcode = '22023';
  end if;
  insert into public.members (class_id, user_id, nickname)
  values (k.id, (select auth.uid()), left(trim(p_nickname), 24))
  on conflict on constraint members_pkey do update set nickname = excluded.nickname;
  return query select k.id, k.title, k.audio_sha256;
end;
$$;

-- Chiusura da parte del docente. Le annotazioni si cancellano subito, la classe resta
-- segnata come chiusa (così i partecipanti ricevono l'evento) e la pulizia
-- quotidiana la toglie quando è chiusa da più di un giorno, con i soprannomi.
create or replace function public.close_class(p_class_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.classes set closed_at = now()
  where id = p_class_id and owner = (select auth.uid()) and closed_at is null;
  if not found then
    raise exception 'class not found, already closed or not yours' using errcode = 'P0002';
  end if;
  delete from public.annotations where class_id = p_class_id;
end;
$$;

-- Guardia sulle annotazioni, prima di ogni insert e update. Classe, id e autore restano
-- quelli della prima scrittura, la classe deve essere aperta e updated_at lo scrive il
-- database, così le versioni seguono un solo orologio. Il blocco condiviso sulla riga della
-- classe mette in fila scrittura e chiusura, che aggiorna quella riga e poi cancella le
-- annotazioni. security definer perché il blocco chiede un permesso che il client non ha.
create or replace function public.annotations_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.class_id <> old.class_id or new.id <> old.id or new.author <> old.author) then
    raise exception 'class, id and author of an annotation are fixed' using errcode = '42501';
  end if;
  perform 1 from public.classes k where k.id = new.class_id and k.closed_at is null for share;
  if not found then
    raise exception 'class not found or closed' using errcode = 'P0002';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.is_class_participant(uuid) from public, anon;
revoke all on function public.create_class(text, text, text) from public, anon;
revoke all on function public.join_class(text, text, text) from public, anon;
revoke all on function public.close_class(uuid) from public, anon;
grant execute on function public.is_class_participant(uuid) to authenticated;
grant execute on function public.create_class(text, text, text) to authenticated;
grant execute on function public.join_class(text, text, text) to authenticated;
grant execute on function public.close_class(uuid) to authenticated;

-- Permessi sulle tabelle ----------------------------------------------------------

-- Il ruolo authenticated (anche gli utenti anonimi di Supabase Auth) riceve solo le
-- operazioni che il client usa; le righe le decidono le politiche RLS qui sotto.
-- Realtime vuole il permesso select per mandare gli eventi a chi ascolta. Su classes e
-- members si inseriscono solo le colonne che scrive create_class; proprietario, iscritto e
-- date vengono dai valori predefiniti.
revoke all on public.classes, public.members, public.annotations from anon, authenticated;
grant select on public.classes to authenticated;
grant insert (code, title, audio_sha256) on public.classes to authenticated;
grant select, delete on public.members to authenticated;
grant insert (class_id, nickname) on public.members to authenticated;
grant select, insert, update on public.annotations to authenticated;

-- Regole di accesso per riga --------------------------------------------------

alter table public.classes enable row level security;
alter table public.members enable row level security;
alter table public.annotations enable row level security;

-- Il proprietario legge la classe anche prima della propria iscrizione, perché l'insert
-- con returning di create_class controlla la riga nuova con questa politica.
create policy "participants read their class" on public.classes
  for select to authenticated using (owner = (select auth.uid()) or public.is_class_participant(id));
create policy "owner creates a class" on public.classes
  for insert to authenticated with check (owner = (select auth.uid()));
-- La chiusura passa da close_class (security definer), che controlla il proprietario nella
-- clausola where; la pulizia quotidiana toglie le righe delle classi.
-- Sulle annotazioni l'update spetta al solo autore e la cancellazione è logica (deleted_at);
-- la guardia annotations_guard tiene ferme classe, id e autore e vuole la classe aperta.

create policy "participants read the roster" on public.members
  for select to authenticated using (public.is_class_participant(class_id));
-- Il docente si iscrive dentro create_class; gli studenti passano da join_class.
create policy "owner enrols as member" on public.members
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.classes k where k.id = class_id and k.owner = (select auth.uid()))
  );
create policy "member leaves" on public.members
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "participants read annotations" on public.annotations
  for select to authenticated using (public.is_class_participant(class_id));
create policy "authors add annotations to open classes" on public.annotations
  for insert to authenticated with check (
    author = (select auth.uid())
    and public.is_class_participant(class_id)
    and exists (select 1 from public.classes k where k.id = class_id and k.closed_at is null)
  );
create policy "authors edit their annotations" on public.annotations
  for update to authenticated
  using (author = (select auth.uid()))
  with check (author = (select auth.uid()) and public.is_class_participant(class_id));

create trigger annotations_guard before insert or update on public.annotations
  for each row execute function public.annotations_guard();

-- Tempo reale -------------------------------------------------------------------

alter publication supabase_realtime add table public.annotations;
alter publication supabase_realtime add table public.members;
alter publication supabase_realtime add table public.classes;

-- Pulizia quotidiana (pg_cron) --------------------------------------------------

create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule(
  'atelier-classe-pulizia',
  '17 3 * * *',
  $$
    delete from public.classes
    where (closed_at is not null and closed_at < now() - interval '1 day')
       or created_at < now() - interval '30 days';
    delete from public.annotations where deleted_at is not null and deleted_at < now() - interval '1 day';
    -- Supabase tiene gli utenti anonimi finché non si cancellano. Escono quelli creati da
    -- più di 30 giorni che non hanno più iscrizioni, classi né annotazioni, così la
    -- cancellazione non porta via a cascata righe ancora in uso. Il progetto Supabase è
    -- dedicato alla classe, quindi tutti i suoi utenti anonimi vengono da qui.
    delete from auth.users u
    where u.is_anonymous is true and u.created_at < now() - interval '30 days'
      and not exists (select 1 from public.members m where m.user_id = u.id)
      and not exists (select 1 from public.classes k where k.owner = u.id)
      and not exists (select 1 from public.annotations a where a.author = u.id);
  $$
);

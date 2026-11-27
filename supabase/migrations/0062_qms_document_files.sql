-- =============================================================================
-- IRDP — QMS: editable source files (Word / Excel) attached to a controlled
-- document.
--
-- The published copy of a form (FM) is a view-only PDF. Staff still need the
-- editable .docx/.xlsx to fill in, so each document can carry extra files.
-- They are kept private in Drive (no public link) and served only through the
-- authenticated route /qms/files/[id]/download.
--
-- One-to-many (not columns on qms_documents) because some forms ship as
-- several files under one doc code (e.g. FM-TR-02-01 part 1 + part 2).
-- =============================================================================

create table qms_document_files (
  id              uuid primary key default gen_random_uuid(),
  document_id     uuid not null references qms_documents(id) on delete cascade,
  label           text,                       -- e.g. "ส่วนที่ 1"; null for a single file
  file_name       text not null,              -- download name, with extension
  mime_type       text not null,
  google_file_id  text not null,
  file_size_bytes bigint,
  sort_order      int  not null default 0,
  uploaded_by     uuid references employees(id),
  created_at      timestamptz not null default now()
);

create index qms_doc_files_doc_idx on qms_document_files (document_id);

alter table qms_document_files enable row level security;

-- Visible exactly when the parent document is visible (active for everyone,
-- history for DCC) — the subquery runs under qms_documents' own RLS.
create policy qmsfile_select on qms_document_files for select to authenticated
  using (exists (select 1 from qms_documents d where d.id = document_id));
create policy qmsfile_write on qms_document_files for all to authenticated
  using (is_dcc()) with check (is_dcc());

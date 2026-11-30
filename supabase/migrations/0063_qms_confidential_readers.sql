-- =============================================================================
-- IRDP — QMS: restricted ("confidential") documents
--
-- Until now qms_documents.confidentiality was stored but never enforced: every
-- employee could read every active document (qmsdoc_select, 0045). This adds
-- a real restriction:
--
--   confidentiality = 'confidential'  → visible only to DCC/admin (is_dcc())
--                                        and to employees on the allowlist
--                                        qms_confidential_readers.
--   anything else                      → unchanged (all employees read active).
--
-- qms_document_files already derives its visibility from the parent document
-- (0062 qmsfile_select = exists parent visible), so Word/Excel attachments of
-- a restricted form are restricted too with no further change.
--
-- The allowlist is managed by admins only, same pattern as
-- qms_document_controllers (0045).
-- =============================================================================

create table qms_confidential_readers (
  employee_id uuid primary key references employees(id) on delete cascade,
  added_at    timestamptz not null default now()
);

alter table qms_confidential_readers enable row level security;

-- DCC/admin see the full list; a reader can see their own row.
create policy qmscr_select on qms_confidential_readers for select to authenticated
  using (is_dcc() or employee_id = current_employee_id());
create policy qmscr_write on qms_confidential_readers for all to authenticated
  using (is_admin()) with check (is_admin());

-- SECURITY DEFINER so the qms_documents policy below can consult the allowlist
-- without depending on the caller's own RLS on qms_confidential_readers.
create or replace function can_read_confidential() returns boolean
language sql stable security definer set search_path = public as $$
  select is_dcc() or exists (
    select 1 from qms_confidential_readers where employee_id = current_employee_id()
  )
$$;

drop policy if exists qmsdoc_select on qms_documents;
create policy qmsdoc_select on qms_documents for select to authenticated
  using (
    is_dcc()
    or (
      status = 'active'
      and (coalesce(confidentiality, 'internal') <> 'confidential' or can_read_confidential())
    )
  );

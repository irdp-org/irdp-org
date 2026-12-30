// Hand-authored from supabase/migrations/0001_init.sql, 0002_storage.sql,
// 0003_business_logic.sql (these migrations are the schema source of truth —
// see CLAUDE.md §6). Replace with the real generated file once the Supabase
// CLI is linked:
//   npx supabase login && npx supabase link --project-ref <ref>
//   npx supabase gen types typescript --linked > lib/database.types.ts

// employees.education jsonb shape (0005_phase1_5.sql)
export type EducationEntry = { degree: string; institution: string; year: string };
// employees.work_history / training_history jsonb shape (0034_history_and_activity_checkin.sql)
export type WorkHistoryEntry = { company: string; position: string; startYear: string; endYear: string; description?: string };
export type TrainingHistoryEntry = { name: string; organizer: string; year: string; note?: string; instructor?: string };

export type RoleT = "employee" | "dept_head" | "hr" | "admin" | "exec";
export type EmployeeStatusT = "active" | "inactive" | "pending";
export type PresenceStatusT = "available" | "busy" | "meeting" | "away";
export type LeaveCodeT = "sick" | "personal" | "vacation" | "unpaid";
export type RequestStatusT =
  | "draft"
  | "submitted"
  | "approved"
  | "rejected"
  | "returned"
  | "cancelled";
export type AttendanceTypeT = "offsite" | "ot" | "wfh";
export type CheckinKindT = "in" | "out" | "wfh_morning" | "wfh_evening";
export type OtTypeT = "weekday_ot" | "holiday_normal" | "holiday_ot";
export type ApprovalActionT = "approve" | "reject" | "return" | "cancel" | "acknowledge" | "edit";
export type AssetStatusT = "in_stock" | "assigned" | "returned" | "broken" | "disposed";
export type AssignStatusT = "pending_accept" | "accepted" | "returned";
export type BookingStatusT = "booked" | "cancelled";
// 0077_booking_approval.sql — NULL on a booking = made before the approval step existed.
export type BookingApprovalT = "pending" | "approved" | "rejected";
export type CalTypeT = "holiday" | "meeting" | "merit" | "activity" | "leave" | "booking" | "announcement";
export type CalScopeT = "org" | "dept" | "personal";
export type StockTxKindT = "purchase" | "deduct" | "return" | "adjust";
export type QmsDocTypeT = "manual" | "procedure" | "work_instruction" | "form";
export type QmsDocStatusT = "active" | "superseded" | "obsolete";

// DAR workflow (0053_qms_dar_workflow.sql) — the ISO doc-code letters
// (QM/PM/WI/FM/SD), kept separate from QmsDocTypeT above since that enum
// predates "SD" and altering it isn't worth the migration risk.
export type QmsDocTypeCodeT = "QM" | "PM" | "WI" | "FM" | "SD";
export type QmsConfidentialityT = "public" | "internal" | "confidential";
// 0066_tasks.sql
export type TaskKindT = "task" | "it_request";
export type TaskPriorityT = "low" | "normal" | "high" | "urgent";
export type TaskStatusT = "todo" | "in_progress" | "waiting" | "done" | "cancelled";
// 0067_knowledge.sql — kb_articles.images jsonb shape
export type KbImage = { name: string; url: string; view_url: string; drive_id: string };
export type QmsDarActionT = "create" | "revise" | "cancel";
export type QmsDarStatusT = "pending" | "approved" | "returned" | "cancelled";
export type QmsQmrDecisionT = "approve" | "meeting" | "other";
export type QmsStepRoleT = "author" | "reviewer" | "approver" | "dcc" | "qmr";
export type QmsStepStatusT = "waiting" | "current" | "approved" | "rejected";
export type QmsDarStep = {
  roles: QmsStepRoleT[]; // usually one role; collapsed to several when the same person holds consecutive steps
  employee_id: string;
  full_name_snapshot: string;
  position_snapshot: string;
  status: QmsStepStatusT;
  acted_at: string | null;
  note: string | null;
  signature_url_snapshot: string | null;
  // Set only when DCC reassigned this step to a stand-in (e.g. the original
  // person is on leave) — keeps who was *supposed* to sign, who actually
  // did, and why, all on the record rather than silently swapping employee_id.
  delegation?: {
    original_employee_id: string;
    original_name_snapshot: string;
    delegated_by_employee_id: string;
    delegated_by_name_snapshot: string;
    reason: string;
    delegated_at: string;
  } | null;
  // Set only when DCC/admin signed this step for the assignee during the
  // system test phase (see DAR_ALLOW_ON_BEHALF in lib/qms-dar.ts). The step
  // still names the person who was supposed to sign; this records who
  // actually pressed the button and why, so the record never reads as if the
  // assignee did it themselves.
  on_behalf?: {
    by_employee_id: string;
    by_name_snapshot: string;
    reason: string;
    at: string;
    // Set when the assignee later confirmed the sign-off themselves
    // (ratifyDarStep). From then on the cover page drops the "signed on
    // behalf" line and dates the signature by this confirmation.
    ratified_at?: string | null;
  } | null;
};

type TableShape<Row, Insert = Partial<Row>, Update = Partial<Row>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

export interface Database {
  public: {
    Tables: {
      departments: TableShape<{
        id: string;
        name: string;
        created_at: string;
      }>;
      employees: TableShape<
        {
          id: string;
          user_id: string | null;
          email: string;
          full_name: string;
          nickname: string | null;
          department_id: string | null;
          role: RoleT;
          position: string | null;
          phone: string | null;
          desk_phone: string | null;
          birthdate: string | null;
          hire_date: string | null;
          address: string | null;
          avatar_url: string | null;
          signature_url: string | null;
          signature_drive_id: string | null;
          status: EmployeeStatusT;
          employee_code: string | null;
          education: EducationEntry[];
          work_history: WorkHistoryEntry[];
          training_history: TrainingHistoryEntry[];
          line_contact: string | null;
          printer_code: string | null;
          contract_sick_days: number | null;
          contract_personal_days: number | null;
          contract_vacation_days: number | null;
          created_at: string;
          updated_at: string;
        },
        {
          id?: string;
          user_id?: string | null;
          email: string;
          full_name: string;
          nickname?: string | null;
          department_id?: string | null;
          role?: RoleT;
          position?: string | null;
          phone?: string | null;
          desk_phone?: string | null;
          birthdate?: string | null;
          hire_date?: string | null;
          address?: string | null;
          avatar_url?: string | null;
          signature_url?: string | null;
          signature_drive_id?: string | null;
          status?: EmployeeStatusT;
          employee_code?: string | null;
          education?: EducationEntry[];
          work_history?: WorkHistoryEntry[];
          training_history?: TrainingHistoryEntry[];
          printer_code?: string | null;
          line_contact?: string | null;
        }
      >;
      // 0073 — online status, kept apart from employees so heartbeats don't
      // write audit_logs or bump employees.updated_at.
      employee_presence: TableShape<{
        employee_id: string;
        last_seen_at: string | null;
        status: PresenceStatusT | null;
        note: string | null;
        status_until: string | null;
        updated_at: string;
      }>;
      // 0073 — who opened whose employee dashboard (PDPA trail, admin-only read).
      employee_profile_views: TableShape<
        { id: number; viewer_id: string; employee_id: string; viewed_at: string },
        { viewer_id: string; employee_id: string; viewed_at?: string }
      >;
      attachments: TableShape<{
        id: string;
        bucket: string;
        path: string;
        filename: string | null;
        content_type: string | null;
        uploaded_by: string | null;
        entity: string | null;
        entity_id: string | null;
        created_at: string;
      }>;
      approvals: TableShape<{
        id: string;
        entity: string;
        entity_id: string;
        actor_id: string;
        action: ApprovalActionT;
        note: string | null;
        created_at: string;
      }>;
      audit_logs: TableShape<{
        id: number;
        actor_id: string | null;
        action: string;
        entity: string;
        entity_id: string | null;
        before: Record<string, unknown> | null;
        after: Record<string, unknown> | null;
        created_at: string;
      }>;
      notifications: TableShape<
        {
          id: string;
          user_id: string;
          type: string;
          title: string;
          body: string | null;
          link: string | null;
          read_at: string | null;
          created_at: string;
        },
        {
          id?: string;
          user_id: string;
          type: string;
          title: string;
          body?: string | null;
          link?: string | null;
          read_at?: string | null;
        }
      >;
      push_subscriptions: TableShape<
        {
          id: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent: string | null;
          created_at: string;
        },
        {
          id?: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent?: string | null;
        }
      >;
      leave_types: TableShape<{
        code: LeaveCodeT;
        name_th: string;
        default_annual_days: number | null;
        accrues_by_tenure: boolean;
        carry_over: boolean;
      }>;
      leave_balances: TableShape<{
        id: string;
        employee_id: string;
        year: number;
        leave_code: LeaveCodeT;
        entitled_hours: number;
        carried_hours: number;
        used_hours: number;
        updated_at: string;
      }>;
      leave_requests: TableShape<{
        id: string;
        employee_id: string;
        leave_code: LeaveCodeT;
        start_at: string;
        end_at: string;
        hours: number;
        reason: string | null;
        cert_url: string | null;
        status: RequestStatusT;
        approver_id: string | null;
        decided_at: string | null;
        exported_at: string | null;
        generated_doc_url: string | null;
        created_at: string;
        updated_at: string;
      }>;
      work_logs: TableShape<{
        id: string;
        employee_id: string;
        work_date: string;
        start_time: string | null;
        end_time: string | null;
        end_auto: boolean;
        tasks: string | null;
        project_id: string | null;
        attachment_url: string | null;
        attachment_drive_id: string | null;
        created_at: string;
        updated_at: string;
      }>;
      projects: TableShape<
        { id: string; name: string; created_by: string | null; created_at: string },
        { id?: string; name: string; created_by?: string | null }
      >;
      day_acknowledgements: TableShape<
        {
          id: string;
          employee_id: string;
          log_date: string;
          comment: string | null;
          acknowledged_by: string;
          acknowledged_at: string;
          updated_at: string;
        },
        {
          id?: string;
          employee_id: string;
          log_date: string;
          comment?: string | null;
          acknowledged_by: string;
          acknowledged_at?: string;
          updated_at?: string;
        }
      >;
      qms_documents: TableShape<
        {
          id: string;
          doc_code: string;
          title: string;
          doc_type: QmsDocTypeT;
          doc_type_code: QmsDocTypeCodeT | null;
          process_code: string | null;
          confidentiality: QmsConfidentialityT | null;
          dar_id: string | null;
          department_id: string;
          version: string;
          status: QmsDocStatusT;
          effective_date: string;
          superseded_by: string | null;
          google_file_id: string;
          google_view_url: string;
          file_size_bytes: number | null;
          uploaded_by: string;
          created_at: string;
        },
        {
          id?: string;
          doc_code: string;
          title: string;
          doc_type: QmsDocTypeT;
          doc_type_code?: QmsDocTypeCodeT | null;
          process_code?: string | null;
          confidentiality?: QmsConfidentialityT | null;
          dar_id?: string | null;
          department_id: string;
          version: string;
          status?: QmsDocStatusT;
          effective_date: string;
          superseded_by?: string | null;
          google_file_id: string;
          google_view_url: string;
          file_size_bytes?: number | null;
          uploaded_by: string;
        },
        {
          status?: QmsDocStatusT;
          superseded_by?: string | null;
          dar_id?: string | null;
          // Re-issued cover after an on-behalf sign-off was confirmed (ratifyDarStep).
          google_file_id?: string;
          google_view_url?: string;
          file_size_bytes?: number | null;
        }
      >;
      qms_document_files: TableShape<
        {
          id: string;
          document_id: string;
          label: string | null;
          file_name: string;
          mime_type: string;
          google_file_id: string;
          file_size_bytes: number | null;
          sort_order: number;
          uploaded_by: string | null;
          created_at: string;
        },
        {
          id?: string;
          document_id: string;
          label?: string | null;
          file_name: string;
          mime_type: string;
          google_file_id: string;
          file_size_bytes?: number | null;
          sort_order?: number;
          uploaded_by?: string | null;
        }
      >;
      qms_document_controllers: TableShape<
        { employee_id: string; added_at: string },
        { employee_id: string }
      >;
      qms_confidential_readers: TableShape<
        { employee_id: string; added_at: string },
        { employee_id: string }
      >;
      // 0067_knowledge.sql
      kb_articles: TableShape<
        {
          id: string;
          title: string;
          category: string;
          tags: string[];
          problem: string | null;
          solution: string | null;
          images: KbImage[];
          author_id: string | null;
          source_task_id: string | null;
          view_count: number;
          created_at: string;
          updated_at: string;
        },
        {
          title: string;
          category?: string;
          tags?: string[];
          problem?: string | null;
          solution?: string | null;
          images?: KbImage[];
          author_id?: string | null;
          source_task_id?: string | null;
        }
      >;
      // 0066_tasks.sql
      it_team: TableShape<{ employee_id: string; added_at: string }, { employee_id: string }>;
      tasks: TableShape<
        {
          id: string;
          kind: TaskKindT;
          title: string;
          detail: string | null;
          plan_name: string | null;
          department_id: string | null;
          created_by: string;
          assignee_id: string | null;
          due_date: string | null;
          priority: TaskPriorityT;
          status: TaskStatusT;
          it_category: string | null;
          location: string | null;
          result_note: string | null;
          completed_at: string | null;
          drive_folder_id: string | null;
          created_at: string;
          updated_at: string;
        },
        {
          kind?: TaskKindT;
          title: string;
          detail?: string | null;
          plan_name?: string | null;
          department_id?: string | null;
          created_by: string;
          assignee_id?: string | null;
          due_date?: string | null;
          priority?: TaskPriorityT;
          status?: TaskStatusT;
          it_category?: string | null;
          location?: string | null;
          result_note?: string | null;
          completed_at?: string | null;
          drive_folder_id?: string | null;
        }
      >;
      // 0081_iso_records.sql — register of filled-in ISO forms.
      qms_records: TableShape<{
        id: string;
        rule_key: string;
        form_code: string | null;
        form_document_id: string | null;
        title: string;
        doc_date: string;
        subject: string;
        ref_no: string | null;
        note: string | null;
        department_id: string | null;
        submitted_by: string;
        drive_folder_id: string;
        folder_path: string;
        confidential: boolean;
        retention_text: string;
        retention_due: string | null;
        status: "draft" | "active" | "cancelled";
        submitted_at: string | null;
        cancel_reason: string | null;
        cancelled_by: string | null;
        cancelled_at: string | null;
        created_at: string;
      }>;
      // 0082_record_rule_settings.sql — storage/retention of forms set by the DCC on the web.
      qms_record_rules: TableShape<{
        rule_key: string;
        doc_code: string | null;
        title: string;
        pm_code: string | null;
        hidden: boolean;
        by_department: boolean;
        drive: string;
        folder: string[];
        shape: "year" | "flat" | "current" | "project" | "product" | "employee" | "car" | "audit_round" | "review_round" | "dept_work";
        confidential: boolean;
        keep: "doc_date" | "forever" | "manual";
        keep_months: number | null;
        keep_text: string;
        updated_by: string | null;
        updated_at: string;
      }>;
      // 0085_vault.sql — employees' password safe; data is always ciphertext.
      vault_keys: TableShape<{ employee_id: string; salt: string; iterations: number; verifier: string; created_at: string }>;
      vault_items: TableShape<{ id: string; employee_id: string; admin_visible: boolean; data: string; created_at: string; updated_at: string }>;
      vault_views: TableShape<{ id: number; item_id: string; owner_id: string; viewer_id: string; viewed_at: string }>;
      // 0078_file_attachments.sql — one register for every file attached from the web
      // (not the old storage-era `attachments` table above).
      file_attachments: TableShape<{
        id: string;
        module: string;
        record_id: string | null;
        employee_id: string | null;
        uploaded_by: string;
        name: string;
        mime_type: string | null;
        size_bytes: number | null;
        drive_file_id: string | null;
        drive_folder_id: string | null;
        upload_session: string | null;
        restricted: boolean;
        status: "uploading" | "ready" | "trashed";
        created_at: string;
        trashed_at: string | null;
      }>;
      task_files: TableShape<{
        id: string;
        task_id: string;
        drive_file_id: string;
        name: string;
        mime_type: string | null;
        web_view_link: string;
        uploaded_by: string | null;
        created_at: string;
      }>;
      task_updates: TableShape<{
        id: string;
        task_id: string;
        actor_id: string | null;
        body: string | null;
        from_status: string | null;
        to_status: string | null;
        created_at: string;
      }>;
      // 0065_tms_contacts.sql
      tms_speakers: TableShape<{
        id: string;
        prefix: string | null;
        first_name: string;
        last_name: string | null;
        title: string | null;
        organization: string | null;
        topics: string[];
        phone: string | null;
        email: string | null;
        line_id: string | null;
        secretary_name: string | null;
        secretary_phone: string | null;
        secretary_email: string | null;
        note: string | null;
        created_by: string | null;
        created_at: string;
        updated_at: string;
      }>;
      tms_mailing_contacts: TableShape<{
        id: string;
        category: string;
        recipient: string | null;
        organization: string;
        division: string | null;
        address: string | null;
        province: string | null;
        postal_code: string | null;
        phone: string | null;
        email: string | null;
        note: string | null;
        created_by: string | null;
        created_at: string;
        updated_at: string;
      }>;
      qms_qmr: TableShape<
        { employee_id: string; added_at: string },
        { employee_id: string }
      >;
      qms_authority_matrix: TableShape<
        {
          id: string;
          process_code: string;
          process_label: string;
          doc_type_code: QmsDocTypeCodeT;
          author_position: string;
          reviewer_position: string;
          approver_position: string;
          updated_at: string;
        },
        {
          id?: string;
          process_code: string;
          process_label: string;
          doc_type_code: QmsDocTypeCodeT;
          author_position: string;
          reviewer_position: string;
          approver_position: string;
        },
        {
          author_position?: string;
          reviewer_position?: string;
          approver_position?: string;
        }
      >;
      qms_dar: TableShape<
        {
          id: string;
          dar_no: string | null;
          action_type: QmsDarActionT;
          doc_code: string;
          title: string;
          doc_type_code: QmsDocTypeCodeT;
          process_code: string;
          department_id: string | null;
          reason: string | null;
          change_summary: string | null;
          confidentiality: QmsConfidentialityT;
          qmr_waived: boolean;
          qmr_waived_by: string | null;
          qmr_waived_at: string | null;
          source_google_file_id: string | null;
          source_google_view_url: string | null;
          source_file_size: number | null;
          source_mime_type: string | null;
          effective_date: string | null;
          target_document_id: string | null;
          resulting_document_id: string | null;
          status: QmsDarStatusT;
          current_step: number;
          steps: QmsDarStep[];
          dcc_check_note: string | null;
          qmr_decision: QmsQmrDecisionT | null;
          qmr_note: string | null;
          created_by: string;
          created_at: string;
          updated_at: string;
        },
        {
          id?: string;
          dar_no?: string | null;
          action_type: QmsDarActionT;
          doc_code: string;
          title: string;
          doc_type_code: QmsDocTypeCodeT;
          process_code: string;
          department_id?: string | null;
          reason?: string | null;
          change_summary?: string | null;
          confidentiality?: QmsConfidentialityT;
          qmr_waived?: boolean;
          qmr_waived_by?: string | null;
          qmr_waived_at?: string | null;
          source_google_file_id?: string | null;
          source_google_view_url?: string | null;
          source_file_size?: number | null;
          source_mime_type?: string | null;
          effective_date?: string | null;
          target_document_id?: string | null;
          resulting_document_id?: string | null;
          status?: QmsDarStatusT;
          current_step?: number;
          steps?: QmsDarStep[];
          dcc_check_note?: string | null;
          qmr_decision?: QmsQmrDecisionT | null;
          qmr_note?: string | null;
          created_by: string;
        },
        {
          dar_no?: string | null;
          resulting_document_id?: string | null;
          status?: QmsDarStatusT;
          current_step?: number;
          steps?: QmsDarStep[];
          dcc_check_note?: string | null;
          qmr_decision?: QmsQmrDecisionT | null;
          qmr_note?: string | null;
          qmr_waived?: boolean;
          qmr_waived_by?: string | null;
          qmr_waived_at?: string | null;
          updated_at?: string;
        }
      >;
      document_numbers: TableShape<{
        id: string;
        department_id: string;
        category_id: string | null;
        year_be: number;
        seq: number;
        doc_no: string;
        title: string;
        recipient: string | null;
        from_name: string | null;
        ref_no: string | null;
        issued_date: string;
        source_date: string | null;
        issued_by: string;
        attachment_drive_id: string | null;
        attachment_url: string | null;
        remark: string | null;
        created_at: string;
        updated_at: string;
      }>;
      document_categories: TableShape<
        {
          id: string;
          department_id: string;
          code: string | null;
          label: string;
          sort_order: number;
          created_by: string | null;
          created_at: string;
        },
        {
          id?: string;
          department_id: string;
          code?: string | null;
          label: string;
          sort_order?: number;
          created_by?: string | null;
        }
      >;
      document_recipients: TableShape<
        { id: string; name: string; created_by: string | null; created_at: string },
        { id?: string; name: string; created_by?: string | null }
      >;
      travel_frequent_locations: TableShape<
        { id: string; employee_id: string; label: string; created_at: string },
        { id?: string; employee_id: string; label: string }
      >;
      travel_trip_templates: TableShape<
        { id: string; employee_id: string; label: string; created_at: string },
        { id?: string; employee_id: string; label: string }
      >;
      travel_trip_template_items: TableShape<
        {
          id: string;
          template_id: string;
          from_location: string | null;
          to_location: string | null;
          mode: string;
          km: number | null;
          amount: number;
          note: string | null;
          sort_order: number;
        },
        {
          id?: string;
          template_id: string;
          from_location?: string | null;
          to_location?: string | null;
          mode: string;
          km?: number | null;
          amount?: number;
          note?: string | null;
          sort_order?: number;
        }
      >;
      work_locations: TableShape<{
        id: string;
        name: string;
        lat: number;
        lng: number;
        radius_m: number;
        required_photos: number;
        active: boolean;
        is_hq: boolean;
        created_at: string;
      }>;
      field_requests: TableShape<{
        id: string;
        employee_id: string;
        type: AttendanceTypeT;
        location_id: string | null;
        location_text: string | null;
        work_date: string;
        planned_start: string | null;
        planned_end: string | null;
        reason: string | null;
        weekly_report: string | null;
        ot_hours: number | null;
        ot_type: OtTypeT | null;
        status: RequestStatusT;
        approver_id: string | null;
        decided_at: string | null;
        exported_at: string | null;
        pay_x1_hours: number;
        pay_x15_hours: number;
        pay_x3_hours: number;
        ot_breakdown: Record<string, unknown> | null;
        attachments: { url: string; name: string; mimeType: string }[];
        created_at: string;
        updated_at: string;
      }>;
      attendance_checkins: TableShape<{
        id: string;
        employee_id: string;
        field_request_id: string | null;
        location_id: string | null;
        kind: CheckinKindT;
        happened_at: string;
        gps_lat: number | null;
        gps_lng: number | null;
        distance_m: number | null;
        within_radius: boolean | null;
        selfie_url: string | null;
        photo_url: string | null;
        is_auto: boolean;
        created_at: string;
      }>;
      vehicles: TableShape<{
        id: string;
        name: string;
        plate: string | null;
        driver_id: string | null;
        active: boolean;
      }>;
      van_bookings: TableShape<{
        id: string;
        vehicle_id: string;
        requester_id: string;
        driver_id: string | null;
        destination: string | null;
        purpose: string | null;
        start_at: string;
        end_at: string;
        status: BookingStatusT;
        has_tollway: boolean;
        has_fuel: boolean;
        other_expense: string | null;
        generated_doc_url: string | null;
        approval_status: BookingApprovalT | null;
        approver_id: string | null;
        decided_at: string | null;
        decision_note: string | null;
        created_at: string;
        updated_at: string;
      }>;
      van_passengers: TableShape<{
        booking_id: string;
        employee_id: string;
      }>;
      rooms: TableShape<{
        id: string;
        name: string;
        size: string | null;
        active: boolean;
      }>;
      room_bookings: TableShape<{
        id: string;
        room_id: string;
        requester_id: string;
        title: string | null;
        start_at: string;
        end_at: string;
        status: BookingStatusT;
        equipment: string[];
        generated_doc_url: string | null;
        approval_status: BookingApprovalT | null;
        approver_id: string | null;
        decided_at: string | null;
        decision_note: string | null;
        created_at: string;
        updated_at: string;
      }>;
      camera_bookings: TableShape<{
        id: string;
        requester_id: string;
        location: string | null;
        purpose: string | null;
        start_at: string;
        end_at: string;
        status: BookingStatusT;
        created_at: string;
        updated_at: string;
      }>;
      calendar_events: TableShape<{
        id: string;
        title: string;
        description: string | null;
        type: CalTypeT;
        scope: CalScopeT;
        department_id: string | null;
        owner_id: string | null;
        start_at: string;
        end_at: string | null;
        all_day: boolean;
        source_module: string | null;
        source_id: string | null;
        google_event_id: string | null;
        google_etag: string | null;
        last_synced_at: string | null;
        location: string | null;
        is_training: boolean;
        organizer: string | null;
        instructor: string | null;
        created_at: string;
        updated_at: string;
      }>;
      activity_checkins: TableShape<
        {
          id: string;
          calendar_event_id: string;
          employee_id: string;
          location: string | null;
          work_location_id: string | null;
          lat: number | null;
          lng: number | null;
          distance_m: number | null;
          within_radius: boolean | null;
          checked_in_at: string;
          checked_out_at: string | null;
          auto_checked_out: boolean;
          created_at: string;
        },
        {
          id?: string;
          calendar_event_id: string;
          employee_id: string;
          location?: string | null;
          work_location_id?: string | null;
          lat?: number | null;
          lng?: number | null;
          distance_m?: number | null;
          within_radius?: boolean | null;
          checked_out_at?: string | null;
          checked_in_at?: string;
        }
      >;
      stock_items: TableShape<
        {
          id: string;
          name: string;
          unit: string | null;
          quantity_on_hand: number;
          category: string | null;
          spec: string | null;
          supplier: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        },
        {
          id?: string;
          name: string;
          unit?: string | null;
          quantity_on_hand?: number;
          category?: string | null;
          spec?: string | null;
          supplier?: string | null;
          created_by?: string | null;
        }
      >;
      stock_transactions: TableShape<
        {
          id: string;
          item_id: string;
          employee_id: string;
          delta: number;
          remaining_after: number;
          note: string | null;
          kind: StockTxKindT;
          total_price: number | null;
          vendor: string | null;
          purchase_date: string | null;
          project: string | null;
          unit_price: number | null;
          ref_doc_no: string | null;
          accounting_ref: string | null;
          job_code: string | null;
          recipient_id: string | null;
          attachment_url: string | null;
          attachment_drive_id: string | null;
          attachment_name: string | null;
          requisition_id: string | null;
          created_at: string;
        },
        {
          id?: string;
          item_id: string;
          employee_id: string;
          delta: number;
          remaining_after: number;
          note?: string | null;
          kind?: StockTxKindT;
          total_price?: number | null;
          vendor?: string | null;
          purchase_date?: string | null;
          project?: string | null;
          unit_price?: number | null;
          ref_doc_no?: string | null;
          accounting_ref?: string | null;
          job_code?: string | null;
          recipient_id?: string | null;
          attachment_url?: string | null;
          attachment_drive_id?: string | null;
          attachment_name?: string | null;
          requisition_id?: string | null;
        }
      >;
      // 0071_stock_jobs.sql
      stock_jobs: TableShape<
        {
          id: string;
          job_code: string;
          name: string;
          is_active: boolean;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        },
        { job_code: string; name: string; is_active?: boolean; created_by?: string | null }
      >;
      // 0070_stock_requisitions.sql
      stock_requisitions: TableShape<{
        id: string;
        doc_no: string;
        year_no: number;
        month_no: number;
        seq: number;
        requisition_date: string;
        department_id: string | null;
        requester_id: string;
        issuer_id: string | null;
        job_code: string | null;
        project: string | null;
        note: string | null;
        // 0074 — approval before goods are issued
        status: "pending" | "approved" | "rejected" | "cancelled";
        approver_id: string | null;
        approved_at: string | null;
        decision_note: string | null;
        auto_approved: boolean;
        requester_signed: boolean;
        issued_at: string | null;
        created_at: string;
      }>;
      stock_requisition_lines: TableShape<{
        id: string;
        requisition_id: string;
        item_id: string;
        qty: number;
        note: string | null;
        sort_order: number;
      }>;
      assets: TableShape<{
        id: string;
        asset_tag: string | null;
        category: string;
        name: string;
        brand: string | null;
        model: string | null;
        serial: string | null;
        price: number | null;
        vendor: string | null;
        purchase_date: string | null;
        license_key: string | null;
        license_seats: number | null;
        license_expires_at: string | null;
        status: AssetStatusT;
        current_holder_id: string | null;
        note: string | null;
        created_at: string;
        updated_at: string;
      }>;
      asset_assignments: TableShape<{
        id: string;
        asset_id: string;
        employee_id: string;
        assigned_by: string | null;
        assigned_at: string;
        accepted_at: string | null;
        returned_at: string | null;
        status: AssignStatusT;
        created_at: string;
      }>;
      training_courses: TableShape<
        {
          id: string;
          name_th: string;
          name_en: string | null;
          open_date: string | null;
          close_date: string | null;
          location: string | null;
          training_dates: string | null;
          description: string | null;
          target_group: string | null;
          objectives: string | null;
          logo_url: string | null;
          is_open: boolean;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        },
        {
          id?: string;
          name_th: string;
          name_en?: string | null;
          open_date?: string | null;
          close_date?: string | null;
          location?: string | null;
          training_dates?: string | null;
          description?: string | null;
          target_group?: string | null;
          objectives?: string | null;
          logo_url?: string | null;
          is_open?: boolean;
          created_by?: string | null;
        }
      >;
      training_batches: TableShape<
        {
          id: string;
          course_id: string;
          batch_no: number | null;
          training_dates: string | null;
          location: string | null;
          note: string | null;
          description: string | null;
          target_group: string | null;
          objectives: string | null;
          created_at: string;
        },
        {
          id?: string;
          course_id: string;
          batch_no?: number | null;
          training_dates?: string | null;
          location?: string | null;
          note?: string | null;
          description?: string | null;
          target_group?: string | null;
          objectives?: string | null;
        }
      >;
      training_participants: TableShape<
        {
          id: string;
          course_id: string;
          batch_id: string | null;
          prefix: string | null;
          first_name: string;
          last_name: string;
          nickname: string | null;
          position: string | null;
          organization: string | null;
          phone: string | null;
          email: string | null;
          note: string | null;
          photo_url: string | null;
          created_at: string;
        },
        {
          id?: string;
          course_id: string;
          batch_id?: string | null;
          prefix?: string | null;
          first_name: string;
          last_name: string;
          nickname?: string | null;
          position?: string | null;
          organization?: string | null;
          phone?: string | null;
          email?: string | null;
          note?: string | null;
          photo_url?: string | null;
        }
      >;
      travel_expense_claims: TableShape<
        {
          id: string;
          employee_id: string;
          title: string | null;
          status: RequestStatusT;
          approver_id: string | null;
          decided_at: string | null;
          total_amount: number;
          attachment_urls: string[];
          generated_doc_url: string | null;
          created_at: string;
          updated_at: string;
        },
        {
          id?: string;
          employee_id: string;
          title?: string | null;
          status?: RequestStatusT;
          approver_id?: string | null;
          decided_at?: string | null;
          total_amount?: number;
          attachment_urls?: string[];
        }
      >;
      travel_expense_items: TableShape<
        {
          id: string;
          claim_id: string;
          travel_date: string;
          from_location: string | null;
          to_location: string | null;
          mode: string;
          km: number | null;
          amount: number;
          note: string | null;
          sort_order: number;
          created_at: string;
        },
        {
          id?: string;
          claim_id: string;
          travel_date: string;
          from_location?: string | null;
          to_location?: string | null;
          mode: string;
          km?: number | null;
          amount?: number;
          note?: string | null;
          sort_order?: number;
        }
      >;
      received_documents: TableShape<
        {
          id: string;
          doc_no: string;
          year_be: number;
          seq: number;
          recipient_name: string | null;
          recipient_emp_id: string | null;
          sender: string | null;
          subject: string | null;
          image_drive_id: string | null;
          image_url: string | null;
          received_by: string | null;
          received_at: string;
          created_at: string;
        },
        {
          id?: string;
          doc_no: string;
          year_be: number;
          seq: number;
          recipient_name?: string | null;
          recipient_emp_id?: string | null;
          sender?: string | null;
          subject?: string | null;
          image_drive_id?: string | null;
          image_url?: string | null;
          received_by?: string | null;
          received_at?: string;
        }
      >;
      org_documents: TableShape<{
        id: string;
        title: string;
        description: string | null;
        category: string;
        storage_path: string | null;
        google_file_id: string | null;
        google_view_url: string | null;
        file_size_bytes: number | null;
        sort_order: number;
        uploaded_by: string | null;
        created_at: string;
      }>;
      announcements: TableShape<{
        id: string;
        title: string;
        body: string;
        cover_url: string | null;
        category: string;
        is_published: boolean;
        notify_push: boolean;
        /** 0080: optional date(s) that put the announcement on the org calendar */
        event_start_at: string | null;
        event_end_at: string | null;
        event_all_day: boolean;
        created_by: string | null;
        created_at: string;
        updated_at: string;
      }>;
      announcement_comments: TableShape<{
        id: string;
        announcement_id: string;
        employee_id: string;
        body: string;
        created_at: string;
      }>;
    };
    Views: {
      employee_directory: {
        Row: {
          id: string;
          full_name: string;
          nickname: string | null;
          department_id: string | null;
          position: string | null;
          avatar_url: string | null;
          role: RoleT;
          status: EmployeeStatusT;
          phone: string | null;
          desk_phone: string | null;
          email: string;
          birthdate: string | null;
        };
        Relationships: [];
      };
      leave_balance_view: {
        Row: {
          id: string;
          employee_id: string;
          year: number;
          leave_code: LeaveCodeT;
          entitled_hours: number;
          carried_hours: number;
          used_hours: number;
          updated_at: string;
          available_hours: number;
          available_days: number;
        };
        Relationships: [];
      };
    };
    Functions: {
      fn_next_record_seq: {
        Args: { p_counter: string; p_year_be: number };
        Returns: number;
      };
      kb_increment_view: {
        Args: { p_id: string };
        Returns: undefined;
      };
      fn_compute_ot: {
        Args: { p_emp: string; p_date: string; p_start: string; p_end: string };
        Returns: {
          eligible: boolean;
          holiday: boolean;
          x1_hours: number;
          x1_5_hours: number;
          x3_hours: number;
          ot_hours: number;
          ot_type: OtTypeT | null;
          break_min: number;
        };
      };
      fn_weekly_ot_summary: {
        Args: { p_emp: string; p_date: string };
        Returns: { week_start: string; week_end: string; week_ot_hours: number; over_36: boolean };
      };
      fn_recompute_leave_balance: {
        Args: { p_emp: string; p_year: number };
        Returns: undefined;
      };
      fn_next_doc_seq: {
        Args: { p_year: number };
        Returns: number;
      };
      fn_next_docnum_seq: {
        Args: { p_department_id: string; p_year: number; p_category_id?: string | null };
        Returns: number;
      };
      fn_adjust_stock: {
        Args: {
          p_item_id: string;
          p_delta: number;
          p_employee_id: string;
          p_note: string | null;
          p_kind?: StockTxKindT;
          p_total_price?: number | null;
          p_vendor?: string | null;
          p_purchase_date?: string | null;
          p_project?: string | null;
          p_unit_price?: number | null;
          p_ref_doc_no?: string | null;
          p_accounting_ref?: string | null;
          p_job_code?: string | null;
          p_recipient_id?: string | null;
          p_attachment_url?: string | null;
          p_attachment_drive_id?: string | null;
          p_attachment_name?: string | null;
        };
        Returns: number;
      };
      fn_create_requisition: {
        Args: {
          p_date: string;
          p_requester_id: string;
          p_job_code: string | null;
          p_project: string | null;
          p_note: string | null;
          p_lines: { item_id: string; qty: number; unit_price: number | null; total_price: number | null; note: string | null }[];
        };
        Returns: { id: string; doc_no: string }[];
      };
      fn_submit_requisition: {
        Args: {
          p_date: string;
          p_requester_id: string;
          p_job_code: string | null;
          p_project: string | null;
          p_note: string | null;
          p_lines: { item_id: string; qty: number; note: string | null }[];
        };
        Returns: { id: string; doc_no: string }[];
      };
      fn_approve_requisition: {
        Args: {
          p_id: string;
          p_approver: string;
          p_auto: boolean;
          p_note: string | null;
          p_priced: { line_id: string; unit_price: number | null; total_price: number | null }[];
        };
        Returns: undefined;
      };
      fn_delete_stock_transaction: {
        Args: { p_tx_id: string };
        Returns: undefined;
      };
    };
    Enums: {
      role_t: RoleT;
      employee_status_t: EmployeeStatusT;
      leave_code_t: LeaveCodeT;
      request_status_t: RequestStatusT;
      attendance_type_t: AttendanceTypeT;
      checkin_kind_t: CheckinKindT;
      ot_type_t: OtTypeT;
      approval_action_t: ApprovalActionT;
      asset_status_t: AssetStatusT;
      assign_status_t: AssignStatusT;
      booking_status_t: BookingStatusT;
      booking_approval_t: BookingApprovalT;
      cal_type_t: CalTypeT;
      cal_scope_t: CalScopeT;
      qms_doc_type_t: QmsDocTypeT;
      qms_doc_status_t: QmsDocStatusT;
    };
    CompositeTypes: Record<string, never>;
  };
}

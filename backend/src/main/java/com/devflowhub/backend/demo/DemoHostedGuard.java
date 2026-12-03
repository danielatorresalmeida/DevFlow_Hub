package com.devflowhub.backend.demo;

import java.sql.SQLException;

/** Verify the hosted slot's identity and required budget objects before admitting any work. */
final class DemoHostedGuard {
    private DemoHostedGuard() {}

    static void verify(DemoSlotReset.Target target, DemoLeaseRegistry.Slot slot) {
        String suffix = slot.name().toLowerCase(java.util.Locale.ROOT);
        String db = "devflow_public_demo_" + suffix;
        String role = "devflow_public_reset_" + suffix;
        try (var connection = target.source().getConnection()) {
            try (var statement = connection.createStatement();
                 var rows = statement.executeQuery("""
                         SELECT current_database(), current_user, session_user, marker, database_name
                         FROM devflow_demo_control.slot_identity WHERE singleton
                         """)) {
                if (!rows.next() || !db.equals(rows.getString(1))
                        || !role.equals(rows.getString(2)) || !role.equals(rows.getString(3))
                        || !target.marker().equals(rows.getObject(4, java.util.UUID.class))
                        || !db.equals(rows.getString(5)) || rows.next()) {
                    throw new IllegalStateException("Hosted demo slot identity mismatch");
                }
            }
            try (var statement = connection.createStatement();
                 var rows = statement.executeQuery("""
                         SELECT
                           (SELECT count(*) FROM devflow_demo_control.record_budget
                            WHERE (table_name, maximum) IN (('projects',25),('tasks',100),
                              ('documents',60),('project_memberships',150))) = 4
                           AND (SELECT count(*) FROM pg_catalog.pg_trigger t
                             JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
                             JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
                             WHERE n.nspname='public' AND c.relname IN
                               ('projects','tasks','documents','project_memberships')
                               AND t.tgname IN ('demo_record_budget_rows','demo_record_budget_truncate')
                               AND t.tgenabled IN ('O','A')
                               AND t.tgfoid='devflow_demo_control.maintain_record_budget()'::regprocedure) = 8
                           AND (SELECT count(*) FROM pg_catalog.pg_constraint c
                             WHERE c.convalidated AND
                             ((c.conrelid='public.projects'::regclass AND c.conname='demo_project_description_budget')
                             OR (c.conrelid='public.tasks'::regclass AND c.conname='demo_task_description_budget')
                             OR (c.conrelid='public.documents'::regclass AND c.conname='demo_document_content_budget'))) = 3
                         """)) {
                if (!rows.next() || !rows.getBoolean(1)) {
                    throw new IllegalStateException("Hosted demo resource guards missing");
                }
            }
        } catch (SQLException failure) {
            // Do not leak connection strings or credential details on startup.
            throw new IllegalStateException("Hosted demo slot verification failed");
        }
    }
}

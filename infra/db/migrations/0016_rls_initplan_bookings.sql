-- 0016 Architecture revision 2026-12-02, batch 2 (ADR-0016 §3, D-3), applied after measurement. Runs as hl_migrator.
-- The bookings policies called the SECURITY DEFINER helpers once per row (such SQL functions are not inlined). Measured on ~100k
-- synthetic bookings for one tenant: admin 30-day metrics 1,128 ms, admin list filtered by status 427 ms. As scalar subqueries the
-- planner evaluates each helper once per statement (InitPlan): 7 ms and 4 ms. Same functions, same arguments, same result — the
-- request's tenant and user are fixed for the transaction (set_config(..., true)) — so who can read or update which booking does not
-- change. Other tables use the same pattern; they change only when a measurement shows the need.
DROP POLICY read ON app.bookings;
CREATE POLICY read ON app.bookings FOR SELECT USING (
  tenant_id = (SELECT app.current_tenant_id())
  AND (patient_id = (SELECT app.current_patient_id()) OR provider_id = (SELECT app.current_provider_id())
       OR (SELECT app.has_role('scheduler', 'tenant_admin'))));

DROP POLICY update_visible ON app.bookings;
CREATE POLICY update_visible ON app.bookings FOR UPDATE
  USING (tenant_id = (SELECT app.current_tenant_id())
         AND (patient_id = (SELECT app.current_patient_id()) OR provider_id = (SELECT app.current_provider_id())
              OR (SELECT app.has_role('scheduler', 'tenant_admin'))))
  WITH CHECK (tenant_id = (SELECT app.current_tenant_id()));

-- Gardes d'intégrité et droits du rôle applicatif (voir « Invariants vérifiés par la base » dans la spécification).

-- 1. Zone, grille, seuil et identifiant EC ne changent plus une fois la commande publiée.
CREATE OR REPLACE FUNCTION group_order_freeze_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> 'draft' AND (
       NEW.ec_code IS DISTINCT FROM OLD.ec_code
    OR NEW.zone_id IS DISTINCT FROM OLD.zone_id
    OR NEW.grid_version_id IS DISTINCT FROM OLD.grid_version_id
    OR NEW.threshold_cents IS DISTINCT FROM OLD.threshold_cents
    OR NEW.delivery_postal_code IS DISTINCT FROM OLD.delivery_postal_code) THEN
    RAISE EXCEPTION 'group_order_frozen: zone, seuil et identifiant EC sont figés après publication'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.ec_code IS DISTINCT FROM OLD.ec_code THEN
    RAISE EXCEPTION 'group_order_frozen: l''identifiant EC ne change jamais' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER group_order_freeze BEFORE UPDATE ON group_order
  FOR EACH ROW EXECUTE FUNCTION group_order_freeze_guard();
--> statement-breakpoint

-- 2. Aucune suppression physique des fiches métier (seule l'anonymisation RGPD modifie les données personnelles).
CREATE OR REPLACE FUNCTION forbid_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'delete_forbidden: aucune fiche n''est effacée (table %)', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER interaction_no_delete BEFORE DELETE ON interaction FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER group_order_no_delete BEFORE DELETE ON group_order FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER participation_no_delete BEFORE DELETE ON participation FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION forbid_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'update_forbidden: le journal ne se modifie pas' USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log FOR EACH ROW EXECUTE FUNCTION forbid_update();
--> statement-breakpoint

-- 3. Le rôle applicatif lit et écrit les données, sans droit sur la structure ni sur l'effacement.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'equideos_app') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO equideos_app';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO equideos_app';
    EXECUTE 'REVOKE UPDATE ON audit_log FROM equideos_app';
    EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO equideos_app';
  END IF;
END $$;

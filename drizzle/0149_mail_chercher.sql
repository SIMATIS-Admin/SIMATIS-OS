-- Recherche dans la copie des mails. Elle s'exécute avec les droits du propriétaire (qui ignore la
-- Row-Level Security) et filtre elle-même sur l'instance du contexte : sous RLS, PostgreSQL refuse
-- l'index de recherche à une requête ordinaire et relit tous les mails.
CREATE FUNCTION mail_chercher(q tsquery) RETURNS TABLE (conversation_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.conversation_id
  FROM mail_messages m
  WHERE m.instance_id = app_current_instance()
    AND m.index_recherche @@ q
    AND NOT m.emplacements && ARRAY['spam', 'corbeille']
  GROUP BY m.conversation_id
  ORDER BY max(m.recu_le) DESC
  LIMIT 500
$$;
--> statement-breakpoint
-- Donnée au seul rôle de l'application, à chaque démarrage (src/db/roles.ts).
REVOKE ALL ON FUNCTION mail_chercher(tsquery) FROM PUBLIC;

-- Rule exceptions whose group, category or model is gone (deleted before deleting took its exceptions with it): a new
-- record could get the same id and inherit a rule nobody set for it.
DELETE FROM rules WHERE scope = 'group' AND NOT EXISTS (SELECT 1 FROM borrower_groups g WHERE g.id = rules.scope_id);
DELETE FROM rules WHERE scope = 'category' AND NOT EXISTS (SELECT 1 FROM categories c WHERE c.id = rules.scope_id);
DELETE FROM rules WHERE scope = 'model' AND NOT EXISTS (SELECT 1 FROM models m WHERE m.id = rules.scope_id);

-- Value and purchase details in core (docs/core-and-plugins.md, step 5). A model's and kit model's value moves from
-- Pricing ("Value if lost") to the core's own field, with the record it was made for, so nothing is lost whether or not
-- Pricing is switched on. Pricing reads it from here now (its migration 014), as Insurance does through core.itemValues.
UPDATE record_fields SET plugin = 'core', field = 'value' WHERE plugin = 'pricing' AND field = 'replacement_value';
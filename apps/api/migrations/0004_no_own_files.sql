-- Sofiflix no longer looks through the files the owner keeps in Premiumize, so the
-- built-in add-on that did is taken out of every configuration and its earlier
-- copies. Premiumize itself stays connected as a service.
UPDATE engine_configs
SET data = json_set(data, '$.addons', (SELECT json_group_array(json(entry.value)) FROM json_each(engine_configs.data, '$.addons') AS entry WHERE json_extract(entry.value, '$.id') <> 'cloud'))
WHERE json_type(data, '$.addons') = 'array';
UPDATE engine_versions
SET data = json_set(data, '$.addons', (SELECT json_group_array(json(entry.value)) FROM json_each(engine_versions.data, '$.addons') AS entry WHERE json_extract(entry.value, '$.id') <> 'cloud'))
WHERE json_type(data, '$.addons') = 'array';
DELETE FROM providers WHERE id = 'cloud';

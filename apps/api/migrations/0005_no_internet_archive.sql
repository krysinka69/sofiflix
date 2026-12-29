-- Internet Archive was the only add-on built into Sofiflix. Everything now comes from
-- add-ons the owner adds, so it is taken out of every configuration and its earlier copies.
UPDATE engine_configs
SET data = json_set(data, '$.addons', (SELECT json_group_array(json(entry.value)) FROM json_each(engine_configs.data, '$.addons') AS entry WHERE json_extract(entry.value, '$.id') <> 'internet-archive'))
WHERE json_type(data, '$.addons') = 'array';
UPDATE engine_versions
SET data = json_set(data, '$.addons', (SELECT json_group_array(json(entry.value)) FROM json_each(engine_versions.data, '$.addons') AS entry WHERE json_extract(entry.value, '$.id') <> 'internet-archive'))
WHERE json_type(data, '$.addons') = 'array';
DELETE FROM providers WHERE id = 'internet-archive';

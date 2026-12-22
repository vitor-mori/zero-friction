// A small JSON Schema checker for the config schema: type, enum, properties, required, additionalProperties,
// items, anyOf, minimum, maximum and local $ref. Enough for scripts/config/templates/config.schema.json; not a general validator.
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const typeOk = (want, v) => [].concat(want).some((t) => t === typeOf(v) || (t === 'number' && typeof v === 'number'));

export function validate(schema, value, root = schema, at = '') {
  if (schema.$ref) {
    const target = schema.$ref.replace(/^#\//, '').split('/').reduce((o, k) => o?.[k], root);
    return target ? validate(target, value, root, at) : [`${at || '(root)'}: unknown $ref ${schema.$ref}`];
  }
  const where = at || '(root)';
  if (schema.anyOf) {
    const ok = schema.anyOf.some((s) => validate(s, value, root, at).length === 0);
    return ok ? [] : [`${where}: does not match any allowed shape`];
  }
  const errors = [];
  if (schema.type && !typeOk(schema.type, value)) return [`${where}: should be ${[].concat(schema.type).join(' or ')}, found ${typeOf(value)}`];
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${where}: ${JSON.stringify(value)} is not one of ${schema.enum.join(', ')}`);
  if (schema.pattern && typeof value === 'string' && !new RegExp(schema.pattern).test(value)) errors.push(`${where}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
  if (schema.minimum !== undefined && typeof value === 'number' && value < schema.minimum) errors.push(`${where}: below ${schema.minimum}`);
  if (schema.maximum !== undefined && typeof value === 'number' && value > schema.maximum) errors.push(`${where}: above ${schema.maximum}`);
  if (typeOf(value) === 'object') {
    for (const k of schema.required || []) if (!(k in value)) errors.push(`${where}: missing ${k}`);
    for (const [k, v] of Object.entries(value)) {
      const sub = schema.properties?.[k];
      if (sub) errors.push(...validate(sub, v, root, at ? `${at}.${k}` : k));
      else if (schema.additionalProperties === false) errors.push(`${where}: unknown key ${k}`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') errors.push(...validate(schema.additionalProperties, v, root, at ? `${at}.${k}` : k));
    }
  }
  if (typeOf(value) === 'array' && schema.items) value.forEach((v, i) => errors.push(...validate(schema.items, v, root, `${at}[${i}]`)));
  return errors;
}

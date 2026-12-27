type JsonSchema = Record<string, unknown>;

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function allowsNull(schema: unknown): boolean {
  if (!isObject(schema)) return false;
  if (schema.type === "null" || (Array.isArray(schema.type) && schema.type.includes("null"))) return true;
  return ["anyOf", "oneOf", "allOf"].some((key) => Array.isArray(schema[key]) && (schema[key] as unknown[]).some(allowsNull));
}

function objectSchema(schema: unknown): JsonSchema {
  if (!isObject(schema)) return {};
  if (isObject(schema.properties)) return schema;
  for (const key of ["anyOf", "oneOf", "allOf"]) {
    if (!Array.isArray(schema[key])) continue;
    const found = (schema[key] as unknown[]).map(objectSchema).find((item) => Object.keys(item).length);
    if (found) return found;
  }
  return {};
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  const encoded = JSON.stringify(value);
  return encoded === undefined ? "null" : encoded;
}

function clean(schema: unknown, value: unknown, optional: boolean): unknown {
  if (optional && (value === "" || (value === null && !allowsNull(schema)))) return undefined;
  if (Array.isArray(value)) {
    const items = isObject(schema) ? schema.items : undefined;
    return value.map((item) => clean(items, item, false));
  }
  if (!isObject(value)) return value;
  const shape = objectSchema(schema);
  const properties = isObject(shape.properties) ? shape.properties : {};
  const required = new Set(Array.isArray(shape.required) ? shape.required.filter((key): key is string => typeof key === "string") : []);
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    const propertySchema = properties[key];
    const next = clean(propertySchema, item, propertySchema !== undefined && !required.has(key));
    if (next === undefined && (item === "" || item === null)) changed = true;
    else {
      out[key] = next;
      if (next !== item) changed = true;
    }
  }
  return changed ? out : value;
}

/** Remove empty optional values before pi validates a tool call. */
export function stripEmptyOptionalArgs<T>(schema: unknown, args: T): T {
  return clean(schema, args, false) as T;
}

export const REPEAT_FAILURE_MESSAGE = "同一个工具调用已连续失败 3 次，请换一种方法或先检查参数，不要继续重复相同调用。";

export interface RepeatFailureBreaker {
  reset(): void;
  before(toolName: string, args: unknown): string | undefined;
  after(toolName: string, args: unknown, isError: boolean): string | undefined;
}

/** Track identical failed calls for one agent turn. */
export function createRepeatFailureBreaker(limit = 3): RepeatFailureBreaker {
  const failures = new Map<string, number>();
  const keyOf = (toolName: string, args: unknown) => `${toolName}\n${canonical(args)}`;
  return {
    reset: () => failures.clear(),
    before(toolName, args) {
      return (failures.get(keyOf(toolName, args)) ?? 0) >= limit ? REPEAT_FAILURE_MESSAGE : undefined;
    },
    after(toolName, args, isError) {
      const key = keyOf(toolName, args);
      if (!isError) {
        failures.delete(key);
        return undefined;
      }
      const count = (failures.get(key) ?? 0) + 1;
      failures.set(key, count);
      return count >= limit ? REPEAT_FAILURE_MESSAGE : undefined;
    },
  };
}

/** Wrap a tool so validation sees normalized optional arguments. */
export function prepareToolArguments<T extends { parameters?: unknown; prepareArguments?: (args: any) => any }>(tool: T): T {
  const previous = tool.prepareArguments;
  return {
    ...tool,
    prepareArguments: (args: any) => {
      const stripped = stripEmptyOptionalArgs(tool.parameters, args);
      return previous ? previous(stripped) : stripped;
    },
  };
}

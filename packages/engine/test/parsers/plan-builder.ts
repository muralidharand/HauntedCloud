/** Builds small Terraform plan JSON documents for tests (the shape of `terraform show -json`). */
export interface PlanResource {
  address: string;
  type?: string;
  values?: Record<string, unknown>;
  sensitive_values?: unknown;
  after_unknown?: unknown;
  after_sensitive?: unknown;
  actions?: string[];
  expressions?: Record<string, unknown>;
}

export function makePlan(resources: PlanResource[], extra: Record<string, unknown> = {}, region = 'us-east-1'): Record<string, unknown> {
  const typeOf = (r: PlanResource): string => r.type ?? r.address.replace(/\[.*$/, '').split('.').slice(-2)[0]!;
  return {
    format_version: '1.2',
    planned_values: {
      root_module: {
        resources: resources.map((r) => ({
          address: r.address,
          mode: 'managed',
          type: typeOf(r),
          name: r.address.split('.').pop(),
          values: r.values ?? {},
          sensitive_values: r.sensitive_values ?? {},
        })),
      },
    },
    resource_changes: resources.map((r) => ({
      address: r.address,
      mode: 'managed',
      type: typeOf(r),
      change: { actions: r.actions ?? ['create'], after_unknown: r.after_unknown ?? {}, after_sensitive: r.after_sensitive ?? {} },
    })),
    configuration: {
      provider_config: { aws: { name: 'aws', expressions: { region: { constant_value: region } } } },
      root_module: {
        resources: resources.map((r) => ({
          address: r.address.replace(/\[.*?\]/g, ''),
          mode: 'managed',
          type: typeOf(r),
          provider_config_key: 'aws',
          expressions: r.expressions ?? {},
        })),
      },
    },
    ...extra,
  };
}

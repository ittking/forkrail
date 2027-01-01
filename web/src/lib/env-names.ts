/** Names the platform keeps for itself (crates/cli/src/deploy.rs, `RESERVED_ENV` and `RESERVED_ENV_PREFIXES`). */
const RESERVED = new Set(['_HANDLER', '_X_AMZN_TRACE_ID', 'AWS_ACCESS_KEY', 'AWS_SECRET_KEY', 'AWS_EXECUTION_ENV', 'HOME', 'LAMBDA_RUNTIME_DIR', 'LAMBDA_TASK_ROOT', 'NOW_REGION', 'PATH', 'PYTHONPATH', 'TEMP', 'TZ'])
const RESERVED_PREFIX = /^(AWS_LAMBDA_|ORBIT_|_X_AMZN_)/
/** The `ORBIT_*` names a project does set, the switches the docs name (deploy.rs, `SWITCH_ENV`). */
const SWITCHES = new Set(['ORBIT_CODE_CACHE', 'ORBIT_MODULE_PACK', 'ORBIT_NEXT_IMAGE_LIBRARY', 'ORBIT_PRIME', 'ORBIT_PRIME_PATHS', 'ORBIT_WHOLE_PACKAGES'])

/** Whether a project can't set `key`: the platform sets it. */
export function reservedEnv(key: string): boolean {
  return !SWITCHES.has(key) && (RESERVED.has(key) || RESERVED_PREFIX.test(key))
}

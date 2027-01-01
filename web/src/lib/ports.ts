/*
 * The hosts of a server without a domain for its apps: each is a port on the server's address
 * (crates/common/src/ports.rs), and its name (`shop.forkrail.internal`) is only the table's.
 */

/** The table's part about them: neither is there on any other install. */
type Ports = { address?: string; ports?: Record<string, number> }

/**
 * Where people reach a host: at its name, or, on a server without a domain for its apps, at the
 * host's port on the server's address (`203.0.113.7:5001`), as its name is only the table's there.
 */
export function reached(r: Ports, host: string): string {
  // With a domain the dashboard has a port too, beside its name.
  const port = r.address && /\.(internal|test)$/.test(host) ? r.ports?.[host] : undefined
  return port ? `${r.address}:${port}` : host
}

/** Its name in the table for an address `reached` gave: anything else is a host's name already. */
export function named(r: Ports, address: string): string {
  const port = r.address && address.startsWith(`${r.address}:`) ? Number(address.slice(r.address.length + 1)) : 0
  return (port && Object.entries(r.ports ?? {}).find(([, p]) => p === port)?.[0]) || address
}

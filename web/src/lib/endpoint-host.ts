export function endpointDisplayHost(endpoint: {
  publicHost?: string | null;
  hostname?: string | null;
  url?: string | null;
}) {
  const usable = (v: string) =>
    v &&
    !/^(localhost|127(?:\.\d+){0,3}|\[?::1\]?|0\.0\.0\.0|\[?::\]?)$/i.test(v) &&
    !v.endsWith(".agent.invalid");
  for (const v of [endpoint.publicHost, endpoint.hostname])
    if (v && usable(v)) return v;
  try {
    const host = new URL(endpoint.url || "").hostname;
    if (usable(host)) return host;
  } catch {}
  return "";
}

export interface PortalEndpointLike {
  publicHost?: string | null;
  hostname?: string | null;
  url?: string | null;
}

export interface PortalTunnelLike {
  commandURL?: string | null;
  configURL?: string | null;
  commandLine?: string | null;
  configLine?: string | null;
  listenHost?: string | null;
  listenPort?: string | number | null;
  tcpPort?: string | null;
  udpPort?: string | null;
  tcpFamily?: string | null;
  udpFamily?: string | null;
  morph?: string | null;
  grade?: string | null;
  cipher?: string | null;
  sharedKey?: string | null;
  network?: string | null;
  tlsMode?: string | null;
  certPath?: string | null;
  keyPath?: string | null;
  rate?: string | number | null;
  etar?: string | number | null;
  dial?: string | null;
  dial4?: string | null;
  dial6?: string | null;
  out?: string | null;
  socks?: string | null;
  next?: string | null;
  up?: string | null;
  down?: string | null;
  mux?: string | null;
  sni?: string | null;
  pin?: string | null;
  logLevel?: string | null;
  endpoint?: PortalEndpointLike | string | null;
}

export interface ServiceEndpoint {
  host: string;
  tcpPort: string;
  udpPort: string;
  tcpFamily: string;
  udpFamily: string;
}

const WILDCARD_HOSTS = new Set(["", "0.0.0.0", "::", "[::]", "*"]);
const QUERY_DEFAULTS = {
  tls: "1",
  morph: "1",
  grade: "core",
  cipher: "aes",
  rate: "0",
  etar: "0",
  out: "direct",
};
const normalizeHost = (host: string) => {
  if (host.startsWith("[") && host.endsWith("]")) {
    try {
      return new URL(`http://${host}`).hostname.slice(1, -1);
    } catch {
      return host;
    }
  }

  return host;
};
const formatHost = (host: string) => {
  const value = normalizeHost(host.trim());

  return value.includes(":") ? `[${value}]` : value;
};

export const formatServiceEndpoint = (endpoint: ServiceEndpoint) => {
  const host = formatHost(endpoint.host || "*");

  if (
    endpoint.tcpPort &&
    endpoint.tcpPort === endpoint.udpPort &&
    endpoint.tcpFamily === "any" &&
    endpoint.udpFamily === "any"
  )
    return `${host}:${endpoint.tcpPort}`;

  return (
    host +
    (["tcp", "udp"] as const)
      .map((carrier) => {
        const port = endpoint[`${carrier}Port`];
        const family = endpoint[`${carrier}Family`];

        return port
          ? `/${carrier}${family === "any" ? "" : family}:${port}`
          : "";
      })
      .join("")
  );
};

export const validateServiceEndpoint = (
  endpoint: ServiceEndpoint,
  allowWildcard = true,
) => {
  const host = normalizeHost(endpoint.host);

  if (
    !host ||
    /[/@?#%[\]<>\s\\]/.test(host) ||
    Array.from(host).some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    )
  )
    throw new Error("Invalid endpoint host");
  if (host.includes(":")) {
    try {
      new URL(`http://[${host}]`);
    } catch {
      throw new Error("Invalid endpoint IPv6 address");
    }
  }
  if (!allowWildcard && host === "*")
    throw new Error("A remote endpoint requires a concrete host");
  if (!endpoint.tcpPort && !endpoint.udpPort)
    throw new Error("At least one TCP or UDP listener is required");
  for (const carrier of ["tcp", "udp"] as const) {
    const port = endpoint[`${carrier}Port`];
    const family = endpoint[`${carrier}Family`];

    if (!port) continue;
    if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)
      throw new Error(
        `${carrier.toUpperCase()} port must be between 1 and 65535`,
      );
    if (!["any", "4", "6"].includes(family))
      throw new Error("Invalid address family");
    if (
      (host.includes(":") && family === "4") ||
      (/^\d+\.\d+\.\d+\.\d+$/.test(host) && family === "6")
    )
      throw new Error("Address family conflicts with the endpoint IP");
  }
};

const parseServiceUrl = (raw: string, allowWildcard: boolean) => {
  // WHATWG rejects the compact empty host alias; normalize it before parsing.
  const normalized = raw.replace(/^(portal:\/\/(?:[^/?#]*@)?):/i, "$1*:");
  const path =
    normalized.split(/[?#]/, 1)[0].split("://")[1]?.split("/").slice(1) ?? [];

  if (path.some((segment) => !/^(tcp|udp)[46]?:\d+$/.test(segment)))
    throw new Error("Invalid carrier path");
  const parsed = new URL(normalized);
  const endpoint: ServiceEndpoint = {
    host: normalizeHost(parsed.hostname),
    tcpPort: "",
    udpPort: "",
    tcpFamily: "any",
    udpFamily: "any",
  };

  if (path.length) {
    if (parsed.port)
      throw new Error("Authority port and carrier path cannot be combined");
    for (const segment of path) {
      const [name, port] = segment.split(":");
      const carrier = name.slice(0, 3) as "tcp" | "udp";

      if (endpoint[`${carrier}Port`]) throw new Error("Duplicate carrier");
      endpoint[`${carrier}Port`] = String(Number(port));
      endpoint[`${carrier}Family`] = name.slice(3) || "any";
    }
  } else {
    endpoint.tcpPort = parsed.port;
    endpoint.udpPort = parsed.port;
  }
  validateServiceEndpoint(endpoint, allowWildcard);

  return { parsed, endpoint };
};

export const parseNextEndpoint = (value: string) => {
  if ((value.match(/@/g) ?? []).length !== 1 || /[?#&\s]/.test(value))
    throw new Error("Next requires one encoded shared key and endpoint");
  const { parsed, endpoint } = parseServiceUrl(`vector://${value}`, false);

  if (!parsed.username || parsed.password || value.split("@")[0].includes(":"))
    throw new Error("Invalid next shared key");
  if (
    new TextEncoder().encode(decodeURIComponent(parsed.username)).length > 255
  )
    throw new Error("Shared key must contain 1 to 255 bytes");

  return endpoint;
};

export const validateSocksEndpoint = (
  value: string,
  allowEmptyHost = false,
) => {
  if (!value || value === "none") throw new Error("SOCKS requires HOST:PORT");
  if (/[&?#\s]/.test(value))
    throw new Error("Reserved SOCKS characters must be percent-encoded");
  const parts = value.split("@");

  if (parts.length > 2) throw new Error("Invalid SOCKS credentials");
  if (parts.length === 2) {
    const credentials = parts[0].split(":");

    if (credentials.length !== 2)
      throw new Error("SOCKS requires USERNAME:PASSWORD");
    for (const credential of credentials) {
      const size = new TextEncoder().encode(
        decodeURIComponent(credential),
      ).length;

      if (size < 1 || size > 255 || /[:/?#[\]@!$&'()*+,;=\s]/.test(credential))
        throw new Error(
          "SOCKS credentials require percent-encoded reserved characters",
        );
    }
  }
  const endpoint = decodeURIComponent(parts.at(-1)!);
  const normalized =
    allowEmptyHost && endpoint.startsWith(":")
      ? `127.0.0.1${endpoint}`
      : endpoint;
  const { parsed } = parseServiceUrl(`socks://${normalized}`, false);

  if (
    parsed.username ||
    parsed.password ||
    parsed.pathname ||
    parsed.search ||
    parsed.hash
  )
    throw new Error("SOCKS requires HOST:PORT");
};

export const validatePortalSNI = (value: string) => {
  if (!value || value === "none") return;
  if (
    value.length > 253 ||
    /[^\x20-\x7E]|[:[\]]/.test(value) ||
    /^\d+\.\d+\.\d+\.\d+$/.test(value)
  )
    throw new Error("SNI must be an ASCII DNS name");
};

// Native queries keep '+' literal and decode nested credentials only after
// splitting their authority delimiters.
const portalQuery = (parsed: URL) => {
  const values = new Map<string, string>();
  const read = (allowed: Set<string>) => {
    for (const pair of parsed.search.slice(1).split("&")) {
      const separator = pair.indexOf("=");
      const rawKey = separator < 0 ? pair : pair.slice(0, separator);
      const rawValue = separator < 0 ? "" : pair.slice(separator + 1);
      let key: string;

      try {
        key = decodeURIComponent(rawKey);
      } catch {
        continue;
      }
      if (!allowed.has(key) || values.has(key)) continue;
      const value = decodeURIComponent(rawValue);

      values.set(
        key,
        key === "out" && value !== "direct" && value !== "egress"
          ? rawValue
          : value,
      );
    }
  };

  read(
    new Set([
      ...Object.keys(QUERY_DEFAULTS),
      "crt",
      "key",
      "dial",
      "dial4",
      "dial6",
    ]),
  );

  return values;
};

const encodeComponent = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

const encodeNativeQuery = (query: URLSearchParams) =>
  Array.from(
    query,
    ([key, value]) =>
      `${encodeComponent(key)}=${
        key === "out" || key === "in" ? value : encodeComponent(value)
      }`,
  ).join("&");

const portalUrlFromCommand = (command?: string | null) => {
  const value = command?.trim() ?? "";

  return /^portal:\/\//i.test(value)
    ? value
    : (value.match(/portal:\/\/[^\s"']+/i)?.[0] ?? "");
};

const hasLegacyRouting = (raw: string) => {
  const seen = new Set<string>();

  for (const pair of (raw.split("?")[1] ?? "").split("&")) {
    const separator = pair.indexOf("=");

    try {
      const key = decodeURIComponent(
        separator < 0 ? pair : pair.slice(0, separator),
      );

      if ((key !== "next" && key !== "socks") || seen.has(key)) continue;
      seen.add(key);
      if (
        decodeURIComponent(separator < 0 ? "" : pair.slice(separator + 1)) !==
        "none"
      )
        return true;
    } catch {
      return true;
    }
  }

  return false;
};

const parsePortalUrl = (raw: string) => {
  try {
    const result = parseServiceUrl(raw, true);

    if (result.parsed.protocol !== "portal:") return null;
    decodeURIComponent(result.parsed.username);

    return result;
  } catch {
    return null;
  }
};

const withoutCredential = (value: string) =>
  value.slice(value.lastIndexOf("@") + 1);
const comparablePortalQuery = (parsed: URL) => {
  const query = portalQuery(parsed);
  const values = new Map<string, string>(
    Object.entries(QUERY_DEFAULTS).map(([key, fallback]) => [
      key,
      query.get(key) ?? fallback,
    ]),
  );

  if (values.get("out") !== "direct" && values.get("out") !== "egress") {
    const endpoint = decodeURIComponent(withoutCredential(values.get("out")!));

    validateSocksEndpoint(values.get("out")!);
    values.set(
      "out",
      formatServiceEndpoint(
        parseServiceUrl(`socks://${endpoint}`, false).endpoint,
      ),
    );
  }
  if (values.get("out") !== "egress") {
    const keys =
      query.has("dial4") || query.has("dial6") ? ["dial4", "dial6"] : ["dial"];

    for (const key of keys) {
      const value = query.get(key) ?? "auto";

      values.set(
        key,
        value.includes(":") ? normalizeHost(`[${value}]`) : value,
      );
    }
  }
  for (const key of ["rate", "etar"])
    values.set(key, String(Number(values.get(key))));
  if (values.get("dial")?.includes(":"))
    values.set("dial", normalizeHost(`[${values.get("dial")}]`));
  if (values.get("morph") === "0") {
    values.delete("grade");
    values.delete("cipher");
  }

  return values;
};
const portalUrlsMatch = (commandURL: string, configURL: string) => {
  const command = parsePortalUrl(commandURL);
  const config = parsePortalUrl(configURL);

  if (
    !command ||
    !config ||
    formatServiceEndpoint(command.endpoint) !==
      formatServiceEndpoint(config.endpoint)
  )
    return false;
  if (
    config.parsed.username &&
    decodeURIComponent(config.parsed.username) !==
      decodeURIComponent(command.parsed.username)
  )
    return false;
  try {
    const expected = comparablePortalQuery(command.parsed);
    const actual = comparablePortalQuery(config.parsed);

    return Array.from(expected).every(
      ([key, value]) => actual.get(key) === value,
    );
  } catch {
    return false;
  }
};

const portalUrlFromTunnel = (tunnel: PortalTunnelLike) => {
  const command =
    portalUrlFromCommand(tunnel.commandURL) ||
    portalUrlFromCommand(tunnel.commandLine);
  const config =
    portalUrlFromCommand(tunnel.configURL) ||
    portalUrlFromCommand(tunnel.configLine);

  return config && (!command || portalUrlsMatch(command, config))
    ? config
    : command;
};

export const portalServiceEndpoint = (
  tunnel: PortalTunnelLike,
): ServiceEndpoint => {
  const fromUrl = parsePortalUrl(portalUrlFromTunnel(tunnel));

  if (fromUrl) return fromUrl.endpoint;
  const legacy = tunnel.tcpPort == null && tunnel.udpPort == null;
  const port = String(tunnel.listenPort ?? "");

  return {
    host: normalizeHost(tunnel.listenHost || "*"),
    tcpPort: legacy
      ? tunnel.network === "udp"
        ? ""
        : port
      : (tunnel.tcpPort ?? ""),
    udpPort: legacy
      ? tunnel.network === "tcp"
        ? ""
        : port
      : (tunnel.udpPort ?? ""),
    tcpFamily: tunnel.tcpFamily || "any",
    udpFamily: tunnel.udpFamily || "any",
  };
};

export const portalNetworkLabel = (tunnel: PortalTunnelLike) => {
  const endpoint = portalServiceEndpoint(tunnel);

  return [endpoint.tcpPort ? "TCP" : "", endpoint.udpPort ? "UDP" : ""]
    .filter(Boolean)
    .join(" + ");
};

export const portalListenerAddresses = (tunnel: PortalTunnelLike) => {
  const endpoint = portalServiceEndpoint(tunnel);
  const canonical = formatServiceEndpoint(endpoint);

  if (!canonical.includes("/")) return [canonical];

  return [
    endpoint.tcpPort ? formatServiceEndpoint({ ...endpoint, udpPort: "" }) : "",
    endpoint.udpPort ? formatServiceEndpoint({ ...endpoint, tcpPort: "" }) : "",
  ].filter(Boolean);
};

// Legacy EVENT logging was removed in Nowhere 2.1.1. Preserve other levels,
// including `none`: IPC telemetry is independent of operational logging.
export const normalizePortalLogLevel = (level?: string | null) =>
  !level || level === "event" ? "info" : level;

export const validSharedKey = (key: string) => /^[a-f0-9]{32}$/.test(key);

export const validatePortalDial = (dial: string, family?: "4" | "6") => {
  if (!dial || dial === "auto") return;
  const ipv4 =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(dial) &&
    dial.split(".").every((part) => Number(part) <= 255);
  let ipv6 = "";

  if (dial.includes(":") && !/[\s%[\]]/.test(dial)) {
    try {
      ipv6 = new URL(`http://[${dial}]`).hostname.slice(1, -1);
    } catch {
      /* Invalid IP. */
    }
  }
  if (
    (!ipv4 && !ipv6) ||
    (family === "4" && !ipv4) ||
    (family === "6" && (!ipv6 || ipv6.startsWith("::ffff:")))
  )
    throw new Error(
      `dial${family ?? ""} requires auto or a matching IP literal`,
    );
};

export const validatePortalRouting = (tunnel: PortalTunnelLike) => {
  if (!["0", "1"].includes(tunnel.morph ?? "1"))
    throw new Error("morph must be 0 or 1");
  if (!["core", "full"].includes(tunnel.grade ?? "core"))
    throw new Error("grade must be core or full");
  if (!["aes", "chacha"].includes(tunnel.cipher ?? "aes"))
    throw new Error("cipher must be aes or chacha");
  if (!validSharedKey(tunnel.sharedKey ?? ""))
    throw new Error(
      "Nowhere 3 requires a 32-character lowercase hexadecimal shared key",
    );
  const out = tunnel.out || "direct";

  if (out === "none")
    throw new Error("out requires direct, egress, or a SOCKS endpoint");
  if (out === "egress") {
    if (tunnel.dial || tunnel.dial4 || tunnel.dial6)
      throw new Error("Egress conflicts with explicit dial settings");
  } else {
    if (out !== "direct") validateSocksEndpoint(out);
    if (tunnel.dial && (tunnel.dial4 || tunnel.dial6))
      throw new Error("dial and dial4/dial6 are mutually exclusive");
    validatePortalDial(tunnel.dial || "auto");
    validatePortalDial(tunnel.dial4 || "auto", "4");
    validatePortalDial(tunnel.dial6 || "auto", "6");
  }
  if (
    (tunnel.next && tunnel.next !== "none") ||
    (tunnel.socks && tunnel.socks !== "none")
  )
    throw new Error(
      "Migrate legacy next/socks routing to out before exporting",
    );
};

export const buildPortalUrl = (tunnel: PortalTunnelLike) => {
  const existing =
    portalUrlFromCommand(tunnel.commandURL) ||
    portalUrlFromCommand(tunnel.commandLine);

  if (existing) {
    const parsed = parsePortalUrl(existing);

    if (
      !parsed ||
      !validSharedKey(decodeURIComponent(parsed.parsed.username)) ||
      hasLegacyRouting(existing)
    )
      return "";
    try {
      const query = portalQuery(parsed.parsed);
      validatePortalRouting({
        sharedKey: decodeURIComponent(parsed.parsed.username),
        morph: query.get("morph"),
        grade: query.get("grade"),
        cipher: query.get("cipher"),
      });
    } catch {
      return "";
    }

    return existing;
  }
  if (!tunnel.sharedKey) return "";
  const endpoint = portalServiceEndpoint(tunnel);

  try {
    validateServiceEndpoint(endpoint);
    validatePortalRouting(tunnel);
  } catch {
    return "";
  }
  const query = new URLSearchParams({
    tls: tunnel.tlsMode || "1",
    morph: tunnel.morph || "1",
    out: tunnel.out || "direct",
  });

  if (query.get("morph") !== "0") {
    query.set("grade", tunnel.grade || "core");
    query.set("cipher", tunnel.cipher || "aes");
  }

  for (const key of ["rate", "etar"] as const) {
    if (tunnel[key] != null && tunnel[key] !== "")
      query.set(key, String(tunnel[key]));
  }
  if (query.get("out") !== "egress") {
    if (tunnel.dial4 || tunnel.dial6) {
      query.set("dial4", tunnel.dial4 || "auto");
      query.set("dial6", tunnel.dial6 || "auto");
    } else query.set("dial", tunnel.dial || "auto");
  }
  if (tunnel.tlsMode === "2") {
    query.set("crt", tunnel.certPath || "");
    query.set("key", tunnel.keyPath || "");
  }

  return `portal://${encodeComponent(tunnel.sharedKey)}@${formatServiceEndpoint(endpoint)}?${encodeNativeQuery(query)}`;
};

const endpointHostname = (endpoint?: PortalEndpointLike | string | null) => {
  if (!endpoint || typeof endpoint === "string") return "";
  if (endpoint.publicHost && !WILDCARD_HOSTS.has(endpoint.publicHost))
    return endpoint.publicHost.trim();
  if (endpoint.hostname && !WILDCARD_HOSTS.has(endpoint.hostname))
    return endpoint.hostname.trim();
  try {
    return new URL(endpoint.url || "").hostname;
  } catch {
    return "";
  }
};

export const deriveVectorUrl = (
  tunnel: PortalTunnelLike,
  endpoint?: PortalEndpointLike | null,
  socks = "127.0.0.1:1080",
) => {
  const commandURL =
    portalUrlFromCommand(tunnel.commandURL) ||
    portalUrlFromCommand(tunnel.commandLine);
  const fromCommand = parsePortalUrl(commandURL);

  if (
    hasLegacyRouting(commandURL) ||
    (tunnel.next && tunnel.next !== "none") ||
    (tunnel.socks && tunnel.socks !== "none")
  )
    return null;
  const fromUrl = parsePortalUrl(portalUrlFromTunnel(tunnel));
  const service = portalServiceEndpoint(tunnel);
  const sharedKey = fromCommand?.parsed.username
    ? decodeURIComponent(fromCommand.parsed.username)
    : tunnel.sharedKey;

  if (!sharedKey || !validSharedKey(sharedKey)) return null;
  if (WILDCARD_HOSTS.has(service.host))
    service.host = normalizeHost(endpointHostname(endpoint ?? tunnel.endpoint));
  if (service.tcpPort) {
    try {
      validateServiceEndpoint({ ...service, udpPort: "" }, false);
      service.udpPort = "";
    } catch {
      service.tcpPort = "";
    }
  }
  try {
    validateServiceEndpoint(service, false);
    validateSocksEndpoint(socks, true);
  } catch {
    return null;
  }
  let sourceQuery: Map<string, string>;

  try {
    sourceQuery = fromUrl ? portalQuery(fromUrl.parsed) : new Map();
    validatePortalRouting({
      sharedKey,
      morph: fromUrl ? sourceQuery.get("morph") : tunnel.morph,
      grade: fromUrl ? sourceQuery.get("grade") : tunnel.grade,
      cipher: fromUrl ? sourceQuery.get("cipher") : tunnel.cipher,
    });
  } catch {
    return null;
  }
  const sourceValue = (key: "morph" | "grade" | "cipher" | "rate" | "etar") =>
    fromUrl
      ? (sourceQuery.get(key) ??
        { morph: "1", grade: "core", cipher: "aes", rate: "0", etar: "0" }[key])
      : String(
          tunnel[key] ??
            { morph: "1", grade: "core", cipher: "aes", rate: "0", etar: "0" }[
              key
            ],
        );
  const query = new URLSearchParams({
    morph: sourceValue("morph"),
    rate: sourceValue("rate"),
    etar: sourceValue("etar"),
    in: socks,
  });
  if (query.get("morph") !== "0") {
    query.set("grade", sourceValue("grade"));
    query.set("cipher", sourceValue("cipher"));
  }

  return `vector://${encodeComponent(sharedKey)}@${formatServiceEndpoint(service)}?${encodeNativeQuery(query)}`;
};

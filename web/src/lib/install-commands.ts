export function shellQuote(value: string) {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

export function buildDashHTTPSCommand(options: {
  scriptUrl: string;
  scriptPath: string;
  version: string;
  domain: string;
  email: string;
  agreeTos: boolean;
}) {
  const domain = options.domain.trim();
  const email = options.email.trim();
  if (
    domain.length > 253 ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
      domain,
    ) ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !options.agreeTos
  ) {
    throw new Error(
      "Enter a valid domain and email, and accept the Let's Encrypt terms.",
    );
  }
  return [
    `curl --retry 3 -fsSL ${shellQuote(options.scriptUrl)} -o ${shellQuote(options.scriptPath)} &&`,
    `sudo bash ${shellQuote(options.scriptPath)} update dash --yes \\`,
    `  --dash-version ${shellQuote(`v${options.version}`)} \\`,
    `  --dash-domain ${shellQuote(domain)} \\`,
    `  --dash-acme-email ${shellQuote(email)} \\`,
    "  --agree-acme-tos",
  ].join("\n");
}

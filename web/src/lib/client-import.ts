export type ImportClient = "anywhere" | "v2rayn" | "shadowrocket";

export function buildClientImport(
  value: string,
  kind: "subscription" | "vector",
  client: ImportClient,
) {
  let subscriptionUrl = value;
  if (!value) return { subscriptionUrl: "", qrUrl: "", importUrl: "" };
  if (client === "shadowrocket" && kind === "subscription") {
    const url = new URL(value);
    // Remove other aliases so the explicit target wins on the server.
    for (const key of ["type", "client", "flag"]) url.searchParams.delete(key);
    url.searchParams.set("target", "shadowrocket");
    subscriptionUrl = url.toString();
  }
  const encoded = () =>
    btoa(
      Array.from(new TextEncoder().encode(subscriptionUrl), (byte) =>
        String.fromCharCode(byte),
      ).join(""),
    );
  const qrUrl =
    client === "shadowrocket" && kind === "subscription"
      ? `sub://${encoded()}`
      : subscriptionUrl;
  const importUrl =
    client === "shadowrocket"
      ? `shadowrocket://add/${qrUrl}`
      : client === "v2rayn"
        ? kind === "subscription"
          ? `v2rayn://install-sub?url=${encodeURIComponent(subscriptionUrl)}&name=NowhereDash`
          : ""
        : `anywhere://add-proxy?link=${encodeURIComponent(subscriptionUrl)}`;
  return { subscriptionUrl, qrUrl, importUrl };
}

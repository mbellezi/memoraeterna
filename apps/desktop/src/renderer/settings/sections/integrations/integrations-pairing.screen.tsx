import { useEffect, useState } from "react";

import { screenTranslator } from "../../../workspace/screen-locale";
import type { ScreenModule } from "../../../workspace/surfaces";
import { SettingsSurface } from "../../SettingsSurface";
import type { GatewayPairing } from "./GatewayRow";
import { IntegrationsSection } from "./IntegrationsSection";
import { fixtures as integrationsFixtures } from "./integrations.screen";

const pairing: GatewayPairing = {
  clientId: "0b6c9a40-7a41-4f10-8c0b-5a0b7f3a9c13",
  token: `memora_${"Q7xZ2kLm9vRt4wYp".repeat(3)}`,
  kind: "chrome-extension",
  endpoint: "http://127.0.0.1:47613"
};

/** Settings fills the content area of the window: the rail's width stands empty beside it. */
export const fullWindow = true;

export const surface = "settings-integrations-pairing";

const t = screenTranslator();

/**
 * The local connection right after "Create pairing" for the Chrome extension (CHX-1): the one
 * connection code shown once, with the address, client id and token folded under "Advanced". The
 * values are fixed and fake; the row builds the code from them as it does after a real pairing.
 */
const section = {
  id: "integrations" as const,
  Section: () => <IntegrationsSection gatewayOpen gatewayPairing={pairing} />
};

/** The Integrations screen's data: a ready gateway and two paired apps. */
export const fixtures: ScreenModule["fixtures"] = integrationsFixtures;

/** As the Integrations screen: the "empty" mode starts from a search that nothing answers. */
function Screen() {
  const [query, setQuery] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    window.app.settings
      .describe()
      .then((result) => live && setQuery(result.entries.length === 0 ? "impressora" : ""))
      .catch(() => live && setQuery(""));
    return () => {
      live = false;
    };
  }, []);
  return (
    <div className="h-screen bg-background text-foreground">
      <SettingsSurface
        key={query ?? "waiting"}
        t={t}
        surface={surface}
        initialSection="integrations"
        sections={{ integrations: section }}
        initialQuery={query ?? ""}
      />
    </div>
  );
}

export function render() {
  return <Screen />;
}

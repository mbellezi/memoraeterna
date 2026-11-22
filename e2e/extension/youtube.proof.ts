import { expect, test } from "@playwright/test";

import { Rig } from "./support/rig.ts";
import { contains, expectWire } from "./support/wire.ts";

// A YouTube-shaped address goes to the YouTube route with only the fields the contract lists.
//
// The extension may script `http://127.0.0.1/*` only, and the toolbar click that would grant
// `activeTab` on a real page cannot be made in a headless run. So this spec loads a COPY of the built
// extension whose manifest has one more host (`http://www.youtube.com/*`) and resolves that name to
// the loopback fixture; everything else in the copy is the build, byte for byte. The proof is of the
// worker's routing, the payload and the popup; the permissions proof is in `manifest.proof.ts` on the
// unmodified build.
test.describe("YouTube", () => {
  let rig: Rig;

  test.beforeAll(async () => {
    rig = await Rig.start("youtube", { youtubeHost: true });
  });
  test.afterAll(async () => {
    await rig?.stop();
  });

  test("a video address (a page on www.youtube.com, a name resolved to loopback and added to a COPY of the build's manifest) is sent to the YouTube route, with no page content, and its notices are told", async () => {
    const page = await rig.open(
      "/watch?v=dQw4w9WgXcQ&t=3&access_token=SECRET-TOKEN-VALUE",
      "www.youtube.com"
    );
    expect(new URL(page.url()).hostname).toBe("www.youtube.com");
    const { pairing, popup } = await rig.pair();
    // The note about the transcript lives in "Saiba mais" (closed: its text is still the page's).
    expect(await popup.evaluate<string>(`document.getElementById("youtubeNote").textContent`)).toBe(
      popup.words("youtubeNote")
    );
    rig.desktop.script.notices = ["no_transcript", "metadata_unavailable"];
    const view = await popup.capturePage();

    expect(view.status).toBe(popup.words("resultStored"));
    expect(view.notices).toEqual([
      popup.words("noticeNoTranscript"),
      popup.words("noticeMetadataUnavailable")
    ]);
    expect(view.notices[0]).toContain("without its transcript");

    await rig.quiet();
    const request = rig.desktop.log.find((entry) => entry.path.startsWith("/v1/capture"));
    const { sessionToken } = await rig.secrets();
    expect(typeof sessionToken === "string" && sessionToken.length > 0, "a session exists").toBe(
      true
    );
    expect(request?.authorization === `Bearer ${sessionToken}`).toBe(true);
    expect(
      contains({ ...request, authorization: undefined, headers: undefined }, pairing.token)
    ).toBe(false);
    expectWire(rig);
    expect(request?.path).toBe("/v1/capture/youtube");
    expect(request?.status).toBe(202);
    expect(rig.desktop.stored[0]?.route).toBe("youtube");
    const sent = rig.desktop.stored[0]?.input as Record<string, unknown>;
    // Only what the contract lists for this route: no HTML, no text, no selection.
    expect(Object.keys(sent).sort()).toEqual([
      "capturedAt",
      "requestId",
      "title",
      "url",
      "videoId",
      "visibleMetadata"
    ]);
    expect(sent.videoId).toBe("dQw4w9WgXcQ");
    expect(sent.title).toBe("A video - YouTube");
    // The address is kept, a token-shaped query parameter is not.
    expect(sent.url).toBe(`http://www.youtube.com:${rig.fixtures.port}/watch?v=dQw4w9WgXcQ&t=3`);
    expect(JSON.stringify(request?.body)).not.toContain("SECRET-TOKEN-VALUE");
  });
});

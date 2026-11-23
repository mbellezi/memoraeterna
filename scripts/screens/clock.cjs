"use strict";
// The pinned clock of the screens tool (SCLOCK). A capture must not depend on the calendar, the time
// of day or the machine's time zone: the fixtures stamp dates from "now" ("há 29 dias", "hoje, 05:25",
// "desde 05:25"), and an exact record of what each capture shows (the contrast record, D69) moved with
// the calendar. So every page the capture process opens renders at one instant, the same for every
// screen, locale, theme and width: `pinnedInstant`, in `pinnedTimeZone`, with the run's own locale.
//
// How, and in what order (`openPinnedWindow`, the only way the capture process makes a window):
//   1. the window is made and loads `about:blank` (no script): the protocol's emulation commands need
//      a renderer, and on a window that has loaded nothing they never answer;
//   2. the DevTools protocol is attached;
//   3. `Emulation.setTimezoneOverride` pins the page's zone (ICU's default: `Date`'s local methods and
//      every `Intl` formatter without a `timeZone`), whatever the machine's zone or the `TZ` it inherited;
//   4. `Emulation.setLocaleOverride` gives the page the run's locale as its default (`Intl` without a
//      locale, `localeCompare` and `toLocale*` with no locale), whatever the machine's language
//      (`navigator.language` stays the machine's: nothing the bundle holds reads it, a guard holds that);
//   5. `Page.enable`, then `Page.addScriptToEvaluateOnNewDocument` installs `installPinnedClock` in the
//      page's main world, which the protocol runs in every new document before any of its own scripts
//      (without `Page.enable` the script is accepted and never runs).
// The overrides and the script hold for the session, across the navigation to the bundle that follows.
// The clock HOLDS at the pinned instant from install until the first `anchor()`: while the bundle is
// evaluated, every fixture stamped at load reads exactly the pin (had it run, a stamp would read the pin
// plus the bundle's evaluation time, which depends on the screens in the run, and sit that far in the
// future of the mount: "há 11 dias" for a fixture's 12). The bundle is one eagerly evaluated chunk
// (`buildBundle` refuses any other), so no fixture module is evaluated after the first anchor. Each
// `anchor()` (the harness calls it at the start of every mount: one page serves a whole run, and a
// capture must not depend on how many ran before it) moves the clock back to the pin and lets it run at
// real speed by a constant offset; `performance.now()`, `requestAnimationFrame` and the timers stay
// real, so transitions, debounces and the tool's own waits behave as in the app. A page that never
// anchors (a contact sheet: images only) keeps the pin.
// Kept free of Electron so the capture process (CommonJS) and the tests share the same code.

/** The instant every capture renders at. */
const pinnedInstant = "2026-11-23T12:00:00-03:00";
/** `pinnedInstant` in epoch milliseconds (an ISO string with an explicit offset parses the same in every zone). */
const pinnedEpochMs = Date.parse(pinnedInstant);
/** The zone every capture renders in (no daylight saving since 2019: UTC-3 all year). */
const pinnedTimeZone = "America/Sao_Paulo";
/** `pinnedInstant` on a wall clock in `pinnedTimeZone`, as the harness reads it back (`YYYY-MM-DD HH:MM`). */
const pinnedWallClock = "2026-11-23 12:00";
/** The DevTools protocol version the capture process attaches. */
const protocolVersion = "1.3";

/**
 * The page side, shipped as source text (`pinScript`): it must not close over anything. It replaces
 * the global `Date` with one whose `Date.now()`, `new Date()` and `Date()` read the pin until the first
 * `anchor()` and `realNow() + offset` after it,
 * and makes `Intl.DateTimeFormat`'s `format()` and `formatToParts()` with no date read the same clock
 * (V8 reads its own clock there, not `Date.now`). Everything else is the real `Date`: `new Date(x)`,
 * `Date.parse`, `Date.UTC`, the prototype and its methods. `window.__screensClock` (not enumerable)
 * lets the harness re-anchor the offset and read the pin back.
 */
function installPinnedClock(scope, pinnedMs, zone) {
  const RealDate = scope.Date;
  const realNow = RealDate.now.bind(RealDate);
  // null: held at the pin (from install until the first anchor).
  let offset = null;
  const now = () => (offset === null ? pinnedMs : realNow() + offset);
  function PinnedDate(...args) {
    if (new.target === undefined) return new RealDate(now()).toString();
    return Reflect.construct(RealDate, args.length === 0 ? [now()] : args, new.target);
  }
  Object.defineProperties(PinnedDate, {
    length: { value: RealDate.length },
    name: { value: "Date" },
    prototype: { value: RealDate.prototype },
    now: { value: now, writable: true, configurable: true },
    parse: { value: RealDate.parse, writable: true, configurable: true },
    UTC: { value: RealDate.UTC, writable: true, configurable: true }
  });
  Object.defineProperty(RealDate.prototype, "constructor", {
    value: PinnedDate,
    writable: true,
    configurable: true
  });
  scope.Date = PinnedDate;

  const formatProto = scope.Intl.DateTimeFormat.prototype;
  const realFormat = Object.getOwnPropertyDescriptor(formatProto, "format").get;
  Object.defineProperty(formatProto, "format", {
    configurable: true,
    get() {
      const bound = realFormat.call(this);
      return (date) => bound(date === undefined ? now() : date);
    }
  });
  const realFormatToParts = formatProto.formatToParts;
  Object.defineProperty(formatProto, "formatToParts", {
    value(date) {
      return realFormatToParts.call(this, date === undefined ? now() : date);
    },
    writable: true,
    configurable: true
  });

  Object.defineProperty(scope, "__screensClock", {
    value: Object.freeze({
      pinnedMs,
      zone,
      /** Moves the clock back to the pinned instant and lets it run; returns `Date.now()` right after. */
      anchor() {
        offset = pinnedMs - realNow();
        return now();
      }
    })
  });
}

/** The script the protocol runs in every new document, before the page's own scripts. */
function pinScript(pinnedMs = pinnedEpochMs, zone = pinnedTimeZone) {
  // The transform that runs the tests may wrap named functions in a helper the page does not have.
  return `(() => { var __name = (target) => target; (${installPinnedClock.toString()})(globalThis, ${JSON.stringify(pinnedMs)}, ${JSON.stringify(zone)}); })();`;
}

/** The run's locale as the protocol's `Emulation.setLocaleOverride` takes it (ICU style: `pt_BR`). */
function icuLocale(locale) {
  if (typeof locale !== "string" || !/^[a-z]{2,3}(-[A-Z]{2})?$/u.test(locale))
    throw new Error(`not a locale the capture can pin: ${String(locale)}`);
  return locale.replace("-", "_");
}

/**
 * Pins a page that has loaded nothing of its own yet: a blank document first (the emulation commands
 * need a renderer), then the zone, the default locale and the clock script, in that order, through the
 * DevTools protocol (attached here; the capture process uses the same session for its focus and motion
 * emulation). Throws if any step is refused: a capture never runs unpinned.
 */
async function pinWebContents(webContents, locale) {
  const pinnedLocale = icuLocale(locale);
  const send = (method, params) => webContents.debugger.sendCommand(method, params);
  await webContents.loadURL("about:blank");
  webContents.debugger.attach(protocolVersion);
  await send("Emulation.setTimezoneOverride", { timezoneId: pinnedTimeZone });
  await send("Emulation.setLocaleOverride", { locale: pinnedLocale });
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: pinScript() });
}

/** The options of every capture window: offscreen, never shown, sandboxed, no Node. */
function captureWindowOptions(width, height) {
  return {
    show: false,
    width,
    height,
    useContentSize: true,
    webPreferences: {
      offscreen: true,
      backgroundThrottling: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  };
}

/**
 * The only way the capture process makes a window (a guard test holds it): the window is pinned
 * before it is returned, so whatever it loads afterwards renders at the pinned instant. If pinning
 * fails the window is destroyed and the error thrown.
 */
async function openPinnedWindow(BrowserWindow, { width, height, locale }) {
  const window = new BrowserWindow(captureWindowOptions(width, height));
  try {
    await pinWebContents(window.webContents, locale);
  } catch (error) {
    window.destroy();
    throw error;
  }
  return window;
}

/**
 * The problems of a page's reading of its own clock at the start of a mount (`rendered.clock`, read by
 * the harness), against the pin and the run's locale; empty when the capture rendered at the pin.
 * `startedAt` may trail the pinned instant by the few milliseconds between the anchor and the read.
 */
const anchorSlackMs = 100;
function clockProblems(clock, locale) {
  if (!clock) return ["the page reported no clock: it was not pinned"];
  const problems = [];
  const lag = Date.parse(clock.startedAt) - pinnedEpochMs;
  if (!(lag >= 0 && lag < anchorSlackMs))
    problems.push(
      `the clock read ${clock.startedAt} at the mount, not the pinned ${pinnedInstant}`
    );
  if (clock.zone !== pinnedTimeZone)
    problems.push(`the page's time zone is ${clock.zone}, not the pinned ${pinnedTimeZone}`);
  // The pinned instant in the page's own local time: proves the zone reached `Date`, not only `Intl`.
  if (clock.localPinned !== pinnedWallClock)
    problems.push(
      `the pinned instant reads ${clock.localPinned} in the page, not ${pinnedWallClock}`
    );
  if (clock.locale !== locale)
    problems.push(`the page's default locale is ${clock.locale}, not the run's ${locale}`);
  return problems;
}

module.exports = {
  anchorSlackMs,
  captureWindowOptions,
  clockProblems,
  icuLocale,
  installPinnedClock,
  openPinnedWindow,
  pinScript,
  pinWebContents,
  pinnedEpochMs,
  pinnedInstant,
  pinnedTimeZone,
  pinnedWallClock,
  protocolVersion
};

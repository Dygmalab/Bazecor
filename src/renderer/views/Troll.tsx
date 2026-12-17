/* Tracking Roll (Troll) prototype page.
 *
 * Picks the two mice used as the sleeve's sensors, runs the calibration and
 * turns the absolute mapping on and off. All the work happens in the main
 * process (src/main/troll); this page only drives it over IPC. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ipcRenderer } from "electron";
import { PageHeader } from "@Renderer/modules/PageHeader";
import { Button } from "@Renderer/components/atoms/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@Renderer/components/atoms/Card";
import TrollKeyboardConnect from "@Renderer/modules/Troll/TrollKeyboardConnect";
import type Device from "../../api/comms/Device";
import type { TrollLive, TrollState } from "../../main/troll/types";
import { SCROLL_KEYS } from "../../main/troll/scrollMode";

const STEP_TEXT: Record<string, { text: string; button: string }> = {
  toBottom: { text: "Slide the sleeve all the way down to the BOTTOM stop.", button: "Next" },
  toTop: { text: "Slide it back up to the TOP stop.", button: "Next" },
  rotateRight: { text: "Rotate the sleeve in the direction that should move the cursor to the RIGHT.", button: "Finish" },
};

const ACTIVE_MS = 400;

const PERMISSIONS = [
  { key: "inputMonitoring", name: "Input Monitoring", why: "to read the sensors" },
  { key: "accessibility", name: "Accessibility", why: "to move the cursor and pass the sensors' clicks on" },
] as const;

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Card className="mb-4">
    <CardHeader>
      <CardTitle>{title}</CardTitle>
    </CardHeader>
    <CardContent className="flex flex-col gap-3">{children}</CardContent>
  </Card>
);

const Troll = ({ onConnect }: { onConnect: (device: Device) => Promise<void> }) => {
  const [state, setState] = useState<TrollState | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const [totals, setTotals] = useState<Record<number, number>>({});
  const [lastSeen, setLastSeen] = useState<Record<number, number>>({});
  const modeRef = useRef<string>("idle");

  useEffect(() => {
    const onState = (_e: unknown, next: TrollState) => {
      if (next.mode !== modeRef.current) setTotals({});
      modeRef.current = next.mode;
      setState(next);
    };
    const onLive = (_e: unknown, live: TrollLive) => {
      setPosition(live.position);
      const devices = Object.keys(live.activity).map(Number);
      if (devices.length === 0) return;
      const now = Date.now();
      setTotals(prev => {
        const next = { ...prev };
        devices.forEach(d => {
          next[d] = (next[d] ?? 0) + live.activity[d];
        });
        return next;
      });
      setLastSeen(prev => {
        const next = { ...prev };
        devices.forEach(d => {
          next[d] = now;
        });
        return next;
      });
    };
    ipcRenderer.on("troll-state", onState);
    ipcRenderer.on("troll-live", onLive);
    ipcRenderer.invoke("troll-get-state").then((s: TrollState) => onState(null, s));
    return () => {
      ipcRenderer.off("troll-state", onState);
      ipcRenderer.off("troll-live", onLive);
    };
  }, []);

  // Re-render so the "moving" highlight fades out.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 200);
    return () => clearInterval(id);
  }, []);

  const chooseDll = useCallback(async () => {
    const result = await ipcRenderer.invoke("open-dialog", {
      title: "Choose interception.dll",
      properties: ["openFile"],
      filters: [{ name: "interception.dll", extensions: ["dll"] }],
    });
    if (!result.canceled && result.filePaths[0]) await ipcRenderer.invoke("troll-set-dll", result.filePaths[0]);
  }, []);

  const toggleDevice = useCallback(
    (device: number) => {
      if (!state) return;
      const selected = state.selected.includes(device)
        ? state.selected.filter(d => d !== device)
        : [...state.selected, device].slice(0, 2);
      ipcRenderer.invoke("troll-set-devices", selected);
    },
    [state],
  );

  if (!state) return null;

  const busy = state.mode !== "idle";
  const backendReady = state.supported && !state.error;
  const canCalibrate = backendReady && state.selected.length > 0;
  const canRun = canCalibrate && state.calibration !== null;
  const { autoLayer } = state;
  const setAutoLayer = (change: Partial<TrollState["autoLayer"]>) => ipcRenderer.invoke("troll-set-autolayer", change);
  const { scroll } = state;
  const setScroll = (change: Partial<TrollState["scroll"]>) => ipcRenderer.invoke("troll-set-scroll", change);
  const { freeze } = state;
  const setFreeze = (change: Partial<TrollState["freeze"]>) => ipcRenderer.invoke("troll-set-freeze", change);
  const now = Date.now();
  const step = state.calibrationStep && state.calibrationStep !== "done" ? STEP_TEXT[state.calibrationStep] : null;

  return (
    <div className="px-3 pb-8">
      <PageHeader text="Tracking Roll (prototype)" />

      {state.captureError && (
        <Card className="mb-4">
          <CardContent>
            <p className="text-red-200">{state.captureError}</p>
          </CardContent>
        </Card>
      )}

      {state.permissions && (
        <Section title="1. macOS permissions">
          {state.error ? <p className="text-red-200">{state.error}</p> : <p className="text-green-200">Ready</p>}
          {PERMISSIONS.map(({ key, name, why }) => (
            <div key={key} className="flex items-center gap-3 text-sm">
              <span className={state.permissions?.[key] ? "text-green-200" : "text-red-200"}>
                {state.permissions?.[key] ? "✓" : "✗"} {name}
              </span>
              <span className="text-gray-300 dark:text-gray-200">{why}</span>
              {!state.permissions?.[key] && (
                <Button variant="secondary" size="sm" onClick={() => ipcRenderer.invoke("troll-request-permission", key)}>
                  Allow
                </Button>
              )}
            </div>
          ))}
          <p className="text-sm text-gray-300 dark:text-gray-200">
            macOS applies a new permission only after Bazecor restarts. Running from a terminal with <code>yarn start</code>? Then
            allow the terminal app (Terminal, iTerm, VS Code…) instead of Bazecor.
          </p>
          <div>
            <Button variant="secondary" size="sm" onClick={() => ipcRenderer.invoke("troll-reload")} disabled={busy}>
              Check again
            </Button>
          </div>
        </Section>
      )}

      {state.platform === "win32" && (
        <Section title="1. Interception driver">
          {state.error ? (
            <p className="text-red-200">{state.error}</p>
          ) : (
            <p className="text-green-200">Ready · {state.dllPath}</p>
          )}
          {state.supported && (
            <>
              <p className="text-sm text-gray-300 dark:text-gray-200">
                Install the driver once with <code>install-interception.exe /install</code> from an administrator terminal and
                restart Windows. Then choose <code>library\x64\interception.dll</code> from the same download.
              </p>
              <div>
                <Button variant="secondary" size="sm" onClick={chooseDll} disabled={busy}>
                  Choose interception.dll
                </Button>
              </div>
            </>
          )}
        </Section>
      )}

      {backendReady && (
        <Section title="2. Sensors">
          <p className="text-sm text-gray-300 dark:text-gray-200">
            Tick the two mice that read the sleeve, in order along the rod (top first). Use Identify and move the sleeve to see
            which ones they are: the row lights up while that mouse moves.
          </p>
          <div className="flex flex-col gap-2">
            {state.mice.map(m => {
              const index = state.selected.indexOf(m.device);
              const moving = now - (lastSeen[m.device] ?? 0) < ACTIVE_MS;
              return (
                <label
                  key={m.device}
                  htmlFor={`troll-mouse-${m.device}`}
                  className={`flex items-center gap-3 rounded-md px-3 py-2 border border-solid transition-colors ${
                    moving ? "border-purple-200 bg-purple-200/20" : "border-gray-100 dark:border-gray-600"
                  }`}
                >
                  <input
                    id={`troll-mouse-${m.device}`}
                    type="checkbox"
                    checked={index >= 0}
                    disabled={busy && state.mode !== "identify"}
                    onChange={() => toggleDevice(m.device)}
                  />
                  <span className="w-16 font-semibold">{index >= 0 ? `Sensor ${index + 1}` : ""}</span>
                  <span className="flex-1">{m.label}</span>
                  <span className="text-xs text-gray-300">#{m.device}</span>
                  {totals[m.device] !== undefined && <span className="w-20 text-right text-xs">{totals[m.device]} counts</span>}
                </label>
              );
            })}
            {state.mice.length === 0 && <p>No mice found.</p>}
          </div>
          <div className="flex gap-2">
            {state.mode === "identify" ? (
              <Button variant="secondary" size="sm" onClick={() => ipcRenderer.invoke("troll-stop")}>
                Stop identifying
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => ipcRenderer.invoke("troll-identify")} disabled={busy}>
                Identify
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => ipcRenderer.invoke("troll-refresh-mice")} disabled={busy}>
              Refresh list
            </Button>
          </div>
        </Section>
      )}

      {backendReady && (
        <Section title="3. Calibration">
          {state.mode === "calibrating" && step ? (
            <>
              <p className="text-lg font-semibold">{step.text}</p>
              <p className="text-sm text-gray-300">
                {state.selected.map((d, i) => `Sensor ${i + 1}: ${totals[d] ?? 0} counts`).join(" · ")}
              </p>
              <div className="flex gap-2">
                <Button variant="primary" size="sm" onClick={() => ipcRenderer.invoke("troll-calibrate-next")}>
                  {step.button}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => ipcRenderer.invoke("troll-stop")}>
                  Cancel
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-gray-300 dark:text-gray-200">
                Push the sleeve against the TOP stop, then press Start. The cursor stays still while calibrating.
              </p>
              {state.calibrationError && <p className="text-red-200">{state.calibrationError}</p>}
              {state.calibration && (
                <p className="text-sm">
                  Travel: {Math.round(state.calibration.travel)} counts ·{" "}
                  {state.calibration.sensors
                    .map(
                      (s, i) =>
                        `Sensor ${i + 1}: slide ${s.slideSign > 0 ? "+" : "-"}${s.slideAxis}, rotate ${
                          s.rotateSign > 0 ? "+" : "-"
                        }${s.slideAxis === "x" ? "y" : "x"}`,
                    )
                    .join(" · ")}
                </p>
              )}
              <div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => ipcRenderer.invoke("troll-calibrate-start")}
                  disabled={!canCalibrate || busy}
                >
                  {state.calibration ? "Calibrate again" : "Start calibration"}
                </Button>
              </div>
            </>
          )}
        </Section>
      )}

      {backendReady && (
        <Section title="4. Use">
          <div className="flex gap-6 items-stretch">
            <div className="relative w-6 h-48 rounded-md bg-gray-100/40 dark:bg-gray-600/60 border border-solid border-gray-100 dark:border-gray-600">
              {position !== null && (
                <div
                  className="absolute left-0 right-0 h-3 rounded-sm bg-purple-200"
                  style={{ top: `calc(${position * 100}% - ${position * 12}px)` }}
                />
              )}
            </div>
            <div className="flex flex-col gap-3 flex-1">
              <p className="text-sm text-gray-300 dark:text-gray-200">
                While running, sliding the sleeve places the cursor at the same height on the monitor column under it (top stop =
                top edge), and rotating it moves the cursor sideways. Push against a stop to re-sync.
              </p>
              <label htmlFor="troll-gain" className="flex items-center gap-3 text-sm">
                Horizontal speed
                <input
                  id="troll-gain"
                  type="range"
                  min={0.1}
                  max={5}
                  step={0.1}
                  value={state.gainX}
                  onChange={e => ipcRenderer.invoke("troll-set-gain", Number(e.target.value))}
                />
                <span className="w-10">{state.gainX.toFixed(1)}×</span>
              </label>
              <label htmlFor="troll-margin" className="flex items-center gap-3 text-sm">
                Edge margin
                <input
                  id="troll-margin"
                  type="range"
                  min={0}
                  max={0.3}
                  step={0.01}
                  value={state.edgeMargin}
                  onChange={e => ipcRenderer.invoke("troll-set-margin", Number(e.target.value))}
                />
                <span className="w-10">{Math.round(state.edgeMargin * 100)}%</span>
                <span className="text-xs text-gray-300">
                  the last part of the travel at each end already counts as the edge, to absorb counts the sensors lose
                </span>
              </label>
              <div>
                {state.mode === "running" ? (
                  <Button variant="secondary" size="sm" onClick={() => ipcRenderer.invoke("troll-stop")}>
                    Stop
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => ipcRenderer.invoke("troll-start")}
                    disabled={!canRun || busy}
                  >
                    Start Troll
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Section>
      )}

      {backendReady && (
        <Section title="5. Auto-layer">
          <p className="text-sm text-gray-300 dark:text-gray-200">
            While the Troll runs, moving the sleeve turns a layer of your keyboard on (put the mouse clicks there), and it goes
            off again once the sleeve rests. A held mouse button keeps it on, so drags aren&apos;t cut short. Based on
            auto-mouse-helper by harnoldcodes.
          </p>
          <TrollKeyboardConnect onConnect={onConnect} />
          <label htmlFor="troll-autolayer-enabled" className="flex items-center gap-3 text-sm">
            <input
              id="troll-autolayer-enabled"
              type="checkbox"
              checked={autoLayer.enabled}
              onChange={e => setAutoLayer({ enabled: e.target.checked })}
            />
            Turn a layer on while the sleeve moves
          </label>
          <label htmlFor="troll-autolayer-layer" className="flex items-center gap-3 text-sm">
            Layer
            <select
              id="troll-autolayer-layer"
              className="rounded-md px-2 py-1 bg-gray-25 dark:bg-gray-600"
              value={autoLayer.layer}
              onChange={e => setAutoLayer({ layer: Number(e.target.value) })}
            >
              {Array.from({ length: 10 }, (_, i) => (
                <option key={i} value={i}>
                  Layer {i + 1}
                </option>
              ))}
            </select>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => ipcRenderer.invoke("troll-test-autolayer")}
              disabled={state.mode === "running" || state.autoLayerActive || !autoLayer.enabled}
            >
              Test layer (10 s)
            </Button>
            {state.autoLayerActive && (
              <span className="rounded-md px-2 py-1 text-xs font-semibold bg-purple-200 text-gray-25">ON</span>
            )}
          </label>
          <label htmlFor="troll-autolayer-threshold" className="flex items-center gap-3 text-sm">
            Sensitivity
            <input
              id="troll-autolayer-threshold"
              type="range"
              min={2}
              max={100}
              step={1}
              value={autoLayer.threshold}
              onChange={e => setAutoLayer({ threshold: Number(e.target.value) })}
            />
            <span className="w-48 text-xs text-gray-300">
              {autoLayer.threshold} counts within {autoLayer.windowMs} ms turn it on
            </span>
          </label>
          <label htmlFor="troll-autolayer-idle" className="flex items-center gap-3 text-sm">
            Idle timeout
            <input
              id="troll-autolayer-idle"
              type="range"
              min={100}
              max={3000}
              step={50}
              value={autoLayer.idleMs}
              onChange={e => setAutoLayer({ idleMs: Number(e.target.value) })}
            />
            <span className="w-48 text-xs text-gray-300">off after {autoLayer.idleMs} ms at rest</span>
          </label>
        </Section>
      )}

      {backendReady && (
        <Section title="6. Scroll key">
          <p className="text-sm text-gray-300 dark:text-gray-200">
            Hold this key and rotate the sleeve to scroll instead of moving the cursor sideways; tap it to keep scrolling until
            the next press. Sliding the sleeve still moves the cursor up and down. Put the key on your keyboard&apos;s mouse layer
            in the Layout Editor (in <strong>F13+</strong>): it types nothing, so it is safe anywhere.
          </p>
          <label htmlFor="troll-scroll-key" className="flex items-center gap-3 text-sm">
            Key
            <select
              id="troll-scroll-key"
              className="rounded-md px-2 py-1 bg-gray-25 dark:bg-gray-600"
              value={scroll.key}
              onChange={e => setScroll({ key: e.target.value as TrollState["scroll"]["key"] })}
            >
              {SCROLL_KEYS.filter(key => key !== freeze.key).map(key => (
                <option key={key} value={key}>
                  {key}
                </option>
              ))}
            </select>
            {state.scrollActive && (
              <span className="rounded-md px-2 py-1 text-xs font-semibold bg-purple-200 text-gray-25">SCROLLING</span>
            )}
          </label>
          <label htmlFor="troll-scroll-speed" className="flex items-center gap-3 text-sm">
            Speed
            <input
              id="troll-scroll-speed"
              type="range"
              min={0.1}
              max={5}
              step={0.1}
              value={scroll.speed}
              onChange={e => setScroll({ speed: Number(e.target.value) })}
            />
            <span className="w-48 text-xs text-gray-300">{scroll.speed.toFixed(1)} px per sensor count</span>
          </label>
          <label htmlFor="troll-scroll-invert" className="flex items-center gap-3 text-sm">
            <input
              id="troll-scroll-invert"
              type="checkbox"
              checked={scroll.invert}
              onChange={e => setScroll({ invert: e.target.checked })}
            />
            Reverse the scroll direction
          </label>
          {state.platform === "darwin" && !state.permissions?.accessibility && (
            <p className="text-sm text-red-200">Scrolling on macOS needs the Accessibility permission (section 1).</p>
          )}
        </Section>
      )}

      {backendReady && (
        <Section title="7. Freeze key">
          <p className="text-sm text-gray-300 dark:text-gray-200">
            Hold this key to keep the cursor still while you move or rotate the sleeve into a more comfortable spot; release it
            and the cursor carries on from where it was. Put the key on your keyboard&apos;s mouse layer in the Layout Editor (in{" "}
            <strong>F13+</strong>).
          </p>
          <label htmlFor="troll-freeze-key" className="flex items-center gap-3 text-sm">
            Key
            <select
              id="troll-freeze-key"
              className="rounded-md px-2 py-1 bg-gray-25 dark:bg-gray-600"
              value={freeze.key}
              onChange={e => setFreeze({ key: e.target.value as TrollState["freeze"]["key"] })}
            >
              {SCROLL_KEYS.filter(key => key !== scroll.key).map(key => (
                <option key={key} value={key}>
                  {key}
                </option>
              ))}
            </select>
            {state.freezeActive && (
              <span className="rounded-md px-2 py-1 text-xs font-semibold bg-purple-200 text-gray-25">FROZEN</span>
            )}
          </label>
        </Section>
      )}
    </div>
  );
};

export default Troll;

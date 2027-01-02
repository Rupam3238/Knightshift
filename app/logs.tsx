"use client";

import { useCallback, useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { get, ref, set } from "firebase/database";
import { getFirebaseServices } from "@/lib/firebase";
import { log, readLog } from "@/lib/log";
import { deviceKey, subscribe } from "@/lib/push-client";

// A step that hangs is reported instead of leaving the report empty.
const within = <T,>(work: Promise<T>) => Promise.race([work, new Promise<never>((_, no) => setTimeout(() => no(new Error("no answer after 8s")), 8000))]);

export function LogsPanel({ user }: { user: User }) {
  const [report, setReport] = useState("Checking…");

  const check = useCallback(async () => {
    const lines: string[] = [];
    const add = async (name: string, value: () => unknown) => {
      try { lines.push(`${name}: ${await within(Promise.resolve(value()))}`); }
      catch (e) { lines.push(`${name}: FAILED ${e instanceof Error ? e.message : e}`); }
    };
    await add("time", () => new Date().toString());
    await add("account", () => user.email);
    await add("browser", () => navigator.userAgent);
    await add("online", () => navigator.onLine);
    await add("secure page", () => window.isSecureContext);
    await add("notification permission", () => ("Notification" in window ? Notification.permission : "NOT SUPPORTED"));
    await add("push supported", () => "PushManager" in window);
    await add("push key in app", () => !!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY);
    await add("service worker", async () => (await navigator.serviceWorker.getRegistration())?.active?.state ?? "NOT REGISTERED");
    await add("subscription", async () => {
      const subscription = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      if (!subscription) return "NONE";
      const saved = await get(ref(getFirebaseServices().db, `push/${user.uid}/${deviceKey(subscription.endpoint)}`));
      return `${new URL(subscription.endpoint).host}, saved in database: ${saved.exists()}`;
    });
    await add("sounds muted", () => localStorage.getItem("muted") === "1");
    const received = await caches.open("ks-log").then((c) => c.match("/sw-log")).then((r) => r?.json()).catch(() => null);
    setReport([...lines, "", "-- pushes received by this device --", ...(received ?? ["none"]), "", "-- app log --", ...readLog()].join("\n"));
  }, [user]);

  useEffect(() => { void check(); }, [check]);

  const run = async (name: string, action: () => Promise<unknown>) => {
    try { log(name, String((await within(action())) ?? "done")); }
    catch (e) { log(name, "FAILED", e); }
    await check();
  };

  const register = async () => {
    if ((await Notification.requestPermission()) !== "granted") return `permission is ${Notification.permission}`;
    const registration = await navigator.serviceWorker.register("/sw.js");
    await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
    await registration.update();
    const subscription = await subscribe();
    if (!subscription) return "this browser cannot subscribe";
    await set(ref(getFirebaseServices().db, `push/${user.uid}/${deviceKey(subscription.endpoint)}`), subscription.toJSON());
    return "registered";
  };

  const serverTest = async (delay: number) => {
    const subscription = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (!subscription) return "not registered, press Register again";
    const response = await fetch("/api/push/test", {
      method: "POST", headers: { authorization: `Bearer ${await user.getIdToken()}` },
      body: JSON.stringify({ key: deviceKey(subscription.endpoint), delay }),
    });
    return `${response.status} ${(await response.text()).slice(0, 200)}`;
  };

  const sound = async () => {
    const audio = new AudioContext();
    await audio.resume();
    const tone = audio.createOscillator();
    tone.connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + 0.6);
    return `audio is ${audio.state}`;
  };

  return (
    <div className="panel">
      <button onClick={() => void run("register", register)}>Register again</button>
      <button onClick={() => void run("local notification", async () => (await navigator.serviceWorker.ready).showNotification("Batman", { body: "Local test" }))}>Test notification from this device</button>
      <button onClick={() => void run("server push", () => serverTest(0))}>Test push now</button>
      <button onClick={() => void run("delayed push", () => serverTest(30))}>Test push in 30 seconds (switch apps)</button>
      <button onClick={() => void run("sound", sound)}>Test sound</button>
      <button onClick={() => void check()}>Refresh</button>
      <button className="primary" onClick={() => void navigator.clipboard.writeText(report).then(() => log("report copied"), () => log("copy failed, select the text below"))}>Copy report</button>
      <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", fontSize: 11, userSelect: "text" }}>{report}</pre>
    </div>
  );
}

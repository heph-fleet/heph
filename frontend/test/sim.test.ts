import { afterEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  SimRequestError,
  addCard,
  addActivity,
  capUsedPercent,
  simLink,
  formatAgo,
  shortHash,
  describeSimError,
  eventTxKind,
  fetchSimState,
  formatCountdown,
  formatSimUsdg,
  sendSimAction,
  shareText,
  shareUrl,
  type SimCard,
} from "../src/lib/sim-client";
import {
  OBSTACLES,
  ROBOT,
  ROOM,
  START,
  ZONES,
  steerTo,
  wrapAngle,
  zoneAt,
  wallsFacing,
} from "../src/lib/sim-world";
import { ORBIT_START, followPose, orbitPose, topPose, turnOrbit } from "../src/lib/sim-camera";
import { recolorMark } from "../src/lib/sim-logo";
import { QUALITY_START, SLOW_SECONDS, judgeQuality, reducedRatio } from "../src/lib/sim-quality";
import { bake } from "../src/components/sim/parts";
import { BoxGeometry, Color, Group, Mesh, MeshStandardMaterial } from "three";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const respond = (status: number, body: unknown) => {
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
};
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error("expected a failure");
    },
    (error: unknown) => error as SimRequestError,
  );

describe("simulator requests", () => {
  it("reports a switched-off simulator as closed", async () => {
    respond(404, { error: "Not found" });
    const error = await failure(fetchSimState("http://api"));
    expect(error.code).toBe("CLOSED");
    expect(describeSimError(error)).toBe("The simulator is not open yet.");
  });

  it("keeps the server's refusal and says how long to wait", async () => {
    respond(429, { error: "Too many actions.", code: "RATE_LIMITED", retryAfterSec: 75 });
    const error = await failure(sendSimAction("http://api", "token", "charge"));
    expect(error.code).toBe("RATE_LIMITED");
    expect(describeSimError(error)).toBe("Too many actions. Try again in 1:15.");
  });

  it("does not invent a result when the network or the response is broken", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    expect((await failure(fetchSimState("http://api"))).code).toBe("UNREACHABLE");
    globalThis.fetch = (async () => new Response("<html>", { status: 502 })) as typeof fetch;
    expect(describeSimError(await failure(fetchSimState("http://api")))).toBe(
      "Chain busy, try again.",
    );
  });

  it("sends the session token with an action", async () => {
    let seen: RequestInit | undefined;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      seen = init;
      return new Response(JSON.stringify({ data: { message: "ok", txHash: "0xab" } }));
    }) as unknown as typeof fetch;
    const result = await sendSimAction("http://api", "abc", "freeze");
    expect(result.txHash).toBe("0xab");
    expect(new Headers(seen?.headers).get("authorization")).toBe("Bearer abc");
    expect(seen?.body).toBe(JSON.stringify({ action: "freeze" }));
  });
});

describe("simulator text", () => {
  it("formats amounts and countdowns", () => {
    expect(formatSimUsdg("10000")).toBe("0.01 USDG");
    expect(formatSimUsdg("3000000")).toBe("3.00 USDG");
    expect(formatSimUsdg(undefined)).toBe("-");
    expect(formatCountdown(119_001)).toBe("2:00");
    expect(formatCountdown(-5)).toBe("0:00");
  });

  it("names the transaction behind a live event, and none without a hash", () => {
    const event = { at: 1, message: "x" };
    expect(eventTxKind({ ...event, type: "sentinel", txHash: "0x1" })).toBe("sentinel_freeze");
    expect(eventTxKind({ ...event, type: "unfrozen", txHash: "0x1" })).toBe("unfreeze");
    expect(eventTxKind({ ...event, type: "tx", txHash: "0x1" })).toBe("payment");
    expect(
      eventTxKind({ ...event, type: "tx", txHash: "0x1", message: "Demo funds returned from x" }),
    ).toBe("recycle");
    expect(eventTxKind({ ...event, type: "sentinel" })).toBeNull();
    expect(eventTxKind({ ...event, type: "blocked", txHash: "0x1" })).toBeNull();
  });

  it("claims an action only for the visitor who made it", () => {
    const card: SimCard = { txHash: "0x1", kind: "sentinel_freeze", own: false, at: 1 };
    expect(shareText(card, "u")).toBe(
      "Sentinel just froze a hijacked robot onchain on @heph_ai: u",
    );
    expect(shareText({ ...card, own: true }, "u")).toBe(
      "I just hijacked a robot on @heph_ai and Sentinel froze it onchain: u",
    );
    // The operator releases the robot, never the visitor.
    expect(shareText({ ...card, kind: "unfreeze", own: true }, "u")).not.toStartWith("I ");
    expect(shareUrl("a & b")).toBe("https://x.com/intent/post?text=a%20%26%20b");
  });

  it("keeps one card per transaction and remembers it is the visitor's own", () => {
    const card: SimCard = { txHash: "0x1", kind: "payment", own: false, at: 1 };
    let cards = addCard([], card);
    cards = addCard(cards, { ...card, own: true });
    cards = addCard(cards, card);
    expect(cards).toEqual([{ ...card, own: true }]);
    for (let i = 2; i < 20; i++) cards = addCard(cards, { ...card, txHash: `0x${i}` });
    expect(cards).toHaveLength(6);
    expect(cards[0].txHash).toBe("0x19");
  });
});

describe("simulator cap bar", () => {
  it("shows the used share of the cap and nothing for missing data", () => {
    expect(capUsedPercent("0", "3000000")).toBe(0);
    expect(capUsedPercent("750000", "3000000")).toBe(25);
    expect(capUsedPercent("4000000", "3000000")).toBe(100);
    expect(capUsedPercent(undefined, "3000000")).toBe(0);
    expect(capUsedPercent("1", "0")).toBe(0);
  });
});

describe("simulator activity", () => {
  const line = (text: string, at: number, txHash?: string) => ({
    text,
    at,
    tone: "info" as const,
    txHash,
  });

  it("drops the second report of one event and keeps separate payments", () => {
    let list = addActivity([], line("Paid", 1_000, "0xa"));
    list = addActivity(list, line("Paid", 1_100, "0xa"));
    list = addActivity(list, line("Paid", 1_200));
    expect(list).toHaveLength(1);
    list = addActivity(list, line("Paid", 1_300, "0xb"));
    expect(list.map((item) => item.txHash)).toEqual(["0xb", "0xa"]);
  });

  it("adds the transaction when the first report had none", () => {
    let list = addActivity([], line("Frozen", 1_000));
    list = addActivity(list, line("Frozen", 1_500, "0xf"));
    expect(list).toHaveLength(1);
    expect(list[0].txHash).toBe("0xf");
  });

  it("keeps a repeated refusal that comes later, and only the newest lines", () => {
    let list = addActivity([], line("Blocked", 0));
    list = addActivity(list, line("Blocked", 5_000));
    expect(list).toHaveLength(2);
    for (let i = 0; i < 20; i++) list = addActivity(list, line(`n${i}`, 10_000 + i));
    expect(list).toHaveLength(8);
    expect(list[0].text).toBe("n19");
  });

  it("formats ages and hashes", () => {
    expect([formatAgo(1_000), formatAgo(42_000), formatAgo(180_000)]).toEqual([
      "now",
      "42s ago",
      "3m ago",
    ]);
    expect(shortHash(`0x${"ab".repeat(32)}`)).toBe("0xababab…abab");
  });
});

describe("simulator camera", () => {
  it("keeps the orbit inside its limits and wraps the angle", () => {
    let orbit = turnOrbit(ORBIT_START, 10, 10, 10);
    expect(orbit.pitch).toBeLessThan(Math.PI / 2);
    expect(orbit.zoom).toBeLessThanOrEqual(1.35);
    expect(Math.abs(orbit.yaw)).toBeLessThanOrEqual(Math.PI);
    orbit = turnOrbit(orbit, 0, -10, 0.001);
    expect(orbit.pitch).toBeGreaterThan(0);
    expect(orbit.zoom).toBeGreaterThanOrEqual(0.45);
  });

  it("stands behind the rover whichever way it faces", () => {
    for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const pose = followPose({ x: 1, z: 1 }, heading, 1.4);
      const ahead = { x: Math.sin(heading), z: Math.cos(heading) };
      const toCamera = (pose.position.x - 1) * ahead.x + (pose.position.z - 1) * ahead.z;
      const toTarget = (pose.target.x - 1) * ahead.x + (pose.target.z - 1) * ahead.z;
      expect(toCamera).toBeLessThan(0);
      expect(toTarget).toBeGreaterThan(0);
      expect(pose.position.y).toBeGreaterThan(2);
    }
  });

  it("shows the whole room from further away on a narrow screen", () => {
    expect(topPose(0.8).position.y).toBeGreaterThan(topPose(1.6).position.y);
    const start = orbitPose(ORBIT_START, 1.4);
    expect(start.position.x).toBeCloseTo(0);
    expect(start.position.z).toBeGreaterThan(0);
  });
});

describe("simulator logo", () => {
  it("removes the black, darkens the light parts and keeps the orange", () => {
    const pixels = new Uint8ClampedArray([
      0, 0, 0, 255, 253, 244, 235, 255, 255, 106, 0, 255, 120, 50, 0, 255,
    ]);
    recolorMark(pixels);
    expect(pixels[3]).toBe(0);
    expect([...pixels.slice(4, 8)]).toEqual([20, 19, 18, 255]);
    expect([...pixels.slice(8, 12)]).toEqual([255, 106, 0, 255]);
    expect(pixels[12]).toBe(255);
    expect(pixels[15]).toBeGreaterThan(100);
    expect(pixels[15]).toBeLessThan(160);
  });
});

describe("simulator quality", () => {
  it("steps down only after several slow seconds in a row", () => {
    let state = QUALITY_START;
    for (let i = 0; i < SLOW_SECONDS - 1; i++) state = judgeQuality(state, 12);
    expect(state.reduced).toBe(false);
    expect(judgeQuality(state, 60).slow).toBe(0);
    expect(judgeQuality(state, 12).reduced).toBe(true);
  });

  it("stays reduced and only lowers sharpness a little", () => {
    let state = QUALITY_START;
    for (let i = 0; i < 40; i++) state = judgeQuality(state, 5);
    expect(judgeQuality(state, 60).reduced).toBe(true);
    expect(reducedRatio(1.5)).toBe(1.15);
    expect(reducedRatio(1)).toBe(1);
  });
});

describe("simulator drawing", () => {
  const paint = (color: number, roughness = 0.5) => new MeshStandardMaterial({ color, roughness });
  const box = (parent: Group, material: MeshStandardMaterial, x: number) => {
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), material);
    mesh.position.x = x;
    parent.add(mesh);
    return mesh;
  };
  const colours = (root: Group) => {
    const seen = new Set<string>();
    root.traverse((object) => {
      const colour = (object as Mesh).geometry?.attributes.color;
      for (let i = 0; i < (colour?.count ?? 0); i++) {
        seen.add(new Color(colour.getX(i), colour.getY(i), colour.getZ(i)).getHexString());
      }
    });
    return [...seen].sort();
  };

  it("joins parts of the same surface and keeps the special ones", () => {
    const group = new Group();
    box(group, paint(0xff0000), 0);
    box(group, paint(0x0000ff), 5);
    const shiny = box(group, paint(0x00ff00, 0.1), 7);
    const glass = box(group, new MeshStandardMaterial({ transparent: true }), 9);
    const wall = new Group();
    wall.userData.separate = true;
    box(wall, paint(0x00ff00), 0);
    group.add(wall);
    bake(group);
    expect(group.children).toHaveLength(4);
    expect(group.children).toContain(shiny);
    expect(group.children).toContain(glass);
    expect(wall.children).toHaveLength(1);
    const joined = group.children.find((c) => ![shiny, glass, wall].includes(c as Mesh)) as Mesh;
    joined.geometry.computeBoundingBox();
    expect(joined.geometry.boundingBox?.max.x).toBeCloseTo(5.5);
    expect((joined.material as MeshStandardMaterial).roughness).toBe(0.5);
  });

  it("keeps every colour when joined parts are joined again", () => {
    const crate = new Group();
    box(crate, paint(0xff0000), 0);
    box(crate, paint(0x0000ff), 2);
    bake(crate);
    expect(colours(crate)).toEqual(["0000ff", "ff0000"]);
    const yard = new Group();
    yard.add(crate);
    box(yard, paint(0x00ff00), 6);
    bake(yard);
    expect(colours(yard)).toEqual(["0000ff", "00ff00", "ff0000"]);
  });
});

describe("simulator status", () => {
  it("shows a green light only while the simulator answers", () => {
    expect(simLink(true, false, false)).toEqual({ label: "Live", light: "active" });
    expect(simLink(false, true, false).light).toBe("warning");
    expect(simLink(false, false, true)).toEqual({ label: "Not open yet", light: "demo" });
    expect(simLink(false, false, false)).toEqual({ label: "Unavailable", light: "danger" });
  });
});

describe("simulator building", () => {
  const inside = (x: number, z: number) =>
    OBSTACLES.some(
      (o) =>
        Math.abs(x - o.x) < o.halfWidth + ROBOT.halfDepth &&
        Math.abs(z - o.z) < o.halfDepth + ROBOT.halfDepth,
    );

  it("keeps every stop inside the room and away from furniture", () => {
    for (const stop of [START, ...Object.values(ZONES)]) {
      expect(Math.abs(stop.x)).toBeLessThan(ROOM.halfWidth - ROBOT.halfDepth);
      expect(Math.abs(stop.z)).toBeLessThan(ROOM.halfDepth - ROBOT.halfDepth);
      expect(inside(stop.x, stop.z)).toBe(false);
    }
  });

  it("has a clear straight path between the stops", () => {
    const stops = [START, ...Object.values(ZONES)];
    for (const a of stops) {
      for (const b of stops) {
        for (let t = 0; t <= 1; t += 0.02) {
          expect(inside(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)).toBe(false);
        }
      }
    }
  });

  it("keeps the door on the back wall, in front of the robot at the start", () => {
    expect(ZONES.door.z).toBeLessThan(START.z);
    expect(ZONES.door.x).toBe(0);
  });

  it("hides only the walls the camera is behind", () => {
    expect(wallsFacing({ x: 0, z: 12 })).toEqual({ back: true, left: true, right: true });
    expect(wallsFacing({ x: 9, z: 0 })).toEqual({ back: true, left: true, right: false });
    expect(wallsFacing({ x: -9, z: -8 })).toEqual({ back: false, left: false, right: true });
  });

  it("steers from any heading and arrives", () => {
    for (const heading of [0, Math.PI / 2, Math.PI, -2.2]) {
      let { x, z } = START;
      let angle = heading;
      let arrived = false;
      for (let i = 0; i < 1_200 && !arrived; i++) {
        const drive = steerTo({ x, z }, angle, ZONES.charger);
        if (!drive) arrived = true;
        else {
          angle = wrapAngle(angle + (drive.turn * ROBOT.turnRate) / 60);
          x += (Math.sin(angle) * drive.throttle * ROBOT.maxSpeed) / 60;
          z += (Math.cos(angle) * drive.throttle * ROBOT.maxSpeed) / 60;
        }
      }
      expect(arrived).toBe(true);
      expect(zoneAt({ x, z })).toBe("charger");
    }
  });
});

describe("simulator page", () => {
  const read = (path: string) => readFileSync(join(import.meta.dir, "..", "src", path), "utf8");

  it("is hidden on a public build until switched on, and not indexed", () => {
    const page = read("app/sim/page.tsx");
    expect(page).toContain('process.env.SIM_PAGE !== "true") notFound()');
    expect(page).toContain("index: false");
  });

  it("always shows the demo label and holds no key", () => {
    // The label sits in the status strip and in the chip that replaces it.
    expect(read("components/sim/SimView.tsx")).toContain(
      "Virtual robot · real transactions · demo budget capped",
    );
    for (const file of ["components/sim/SimView.tsx", "lib/sim-client.ts"]) {
      expect(read(file)).not.toMatch(/PRIVATE_KEY|SESSION_KEY|SECRET/);
    }
  });
});

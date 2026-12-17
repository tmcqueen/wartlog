import { useState } from "react";
import { Dialog } from "./Menu";

const KINDS = [
  { value: "otlp-grpc", text: "OpenTelemetry (OTLP/gRPC)" },
  { value: "http", text: "HTTP (OTLP/HTTP and NDJSON)" },
  { value: "ndjson-tcp", text: "NDJSON over TCP" },
  { value: "journald", text: "journald" },
  { value: "kubernetes", text: "Kubernetes" },
];

const q = (s: string) => JSON.stringify(s);
const list = (s: string) =>
  "[" +
  s
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x !== "")
    .map(q)
    .join(", ") +
  "]";

const defaultListen = (k: string) => (k === "otlp-grpc" ? "127.0.0.1:4317" : k === "http" ? "127.0.0.1:4318" : "127.0.0.1:5170");

/**
 * One dialog for every source kind: fills a config table, shows the TOML it will add and how a
 * program sends to it, then asks wartlogd to add it (the daemon writes wartlog.toml).
 */
export function AddSourceDialog({ onAdd, onClose }: { onAdd: (role: string, toml: string) => void; onClose: () => void }) {
  const [kind, setKind] = useState("otlp-grpc");
  const [name, setName] = useState("");
  const [listen, setListen] = useState(defaultListen("otlp-grpc"));
  const [fwd, setFwd] = useState("");
  const [srcName, setSrcName] = useState("tcp");
  const [journal, setJournal] = useState("user");
  const [ctx, setCtx] = useState("");
  const [ns, setNs] = useState("");
  const [sel, setSel] = useState("");
  const [backfill, setBackfill] = useState("24h");
  const role = kind === "journald" || kind === "kubernetes" ? "collector" : "receiver";

  const changeKind = (k: string) => {
    setKind(k);
    setListen(defaultListen(k));
    setBackfill(k === "kubernetes" ? "1h" : "24h");
  };

  const n = name.trim() !== "" ? "name = " + q(name.trim()) + "\n" : "";
  const toml =
    kind === "otlp-grpc"
      ? `type = "otlp-grpc"\n${n}listen = ${q(listen)}` + (fwd.trim() !== "" ? `\nforward = [{ endpoint = ${q(fwd.trim())} }]` : "")
      : kind === "http"
        ? `type = "http"\n${n}listen = ${q(listen)}`
        : kind === "ndjson-tcp"
          ? `type = "ndjson-tcp"\n${n}listen = ${q(listen)}\nsource = ${q(srcName)}`
          : kind === "journald"
            ? `type = "journald"\n${n}journals = [${q(journal)}]\nbackfill = ${q(backfill)}`
            : `type = "kubernetes"\n${n}` +
              (ctx.trim() !== "" ? `context = ${q(ctx.trim())}\n` : "") +
              `namespaces = ${list(ns)}` +
              (sel.trim() !== "" ? `\nlabel_selector = ${q(sel.trim())}` : "") +
              `\nbackfill = ${q(backfill)}`;
  const snippet =
    kind === "otlp-grpc"
      ? `OTEL_EXPORTER_OTLP_ENDPOINT=http://${listen}`
      : kind === "http"
        ? `OTEL_EXPORTER_OTLP_ENDPOINT=http://${listen} OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf\ncurl --data-binary @app.ndjson 'http://${listen}/ingest?source=my-app'`
        : kind === "ndjson-tcp"
          ? `my-app 2>&1 | nc ${listen.replace(":", " ")}`
          : kind === "journald"
            ? journal === "system"
              ? "Reading the system journal needs membership in the systemd-journal group."
              : "Reads your user journal."
            : "Reads pod logs through the API server with your kubeconfig; nothing is installed in the cluster.";

  return (
    <Dialog title="Add source" onClose={onClose} width={580}>
      <div className="form">
        <label>Kind</label>
        <select value={kind} onChange={(e) => changeKind(e.target.value)}>
          {KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.text}
            </option>
          ))}
        </select>
        <label>Name</label>
        <input value={name} placeholder="optional" onChange={(e) => setName(e.target.value)} />
        {role === "receiver" && (
          <>
            <label>Listen</label>
            <input value={listen} onChange={(e) => setListen(e.target.value)} />
          </>
        )}
        {kind === "otlp-grpc" && (
          <>
            <label>Forward to</label>
            <input value={fwd} placeholder="http://localhost:18889 (Aspire dashboard, optional)" onChange={(e) => setFwd(e.target.value)} />
          </>
        )}
        {kind === "ndjson-tcp" && (
          <>
            <label>Source name</label>
            <input value={srcName} onChange={(e) => setSrcName(e.target.value)} />
          </>
        )}
        {kind === "journald" && (
          <>
            <label>Journal</label>
            <select value={journal} onChange={(e) => setJournal(e.target.value)}>
              <option>user</option>
              <option>system</option>
            </select>
          </>
        )}
        {kind === "kubernetes" && (
          <>
            <label>Context</label>
            <input value={ctx} placeholder="current context" onChange={(e) => setCtx(e.target.value)} />
            <label>Namespaces</label>
            <input value={ns} placeholder="all, or a comma separated list" onChange={(e) => setNs(e.target.value)} />
            <label>Label selector</label>
            <input value={sel} placeholder="app.kubernetes.io/part-of=shop" onChange={(e) => setSel(e.target.value)} />
          </>
        )}
        {role === "collector" && (
          <>
            <label>Backfill</label>
            <input value={backfill} onChange={(e) => setBackfill(e.target.value)} />
          </>
        )}
      </div>
      <div className="muted">Adds to wartlog.toml:</div>
      <pre className="code">{`[[${role}]]\n${toml}`}</pre>
      <div className="muted">To send:</div>
      <pre className="code">{snippet}</pre>
      <div className="dbuttons">
        <button onClick={onClose}>Cancel</button>
        <button
          className="primary"
          onClick={() => {
            onAdd(role, toml);
            onClose();
          }}
        >
          Add
        </button>
      </div>
    </Dialog>
  );
}

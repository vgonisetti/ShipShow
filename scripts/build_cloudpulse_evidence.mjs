import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const outDir = path.resolve("validation_run/phase_10_1/evidence_input");
fs.mkdirSync(outDir, { recursive: true });

const dashPng = path.join(outDir, "cloudpulse_cluster_dashboard.png");
const metricsPng = path.join(outDir, "cloudpulse_telemetry_metrics.png");

// 1. Cluster Dashboard (Landscape 1920x1080)
const dashFilter = [
  "color=c=0x0B0F19:s=1920x1080:d=1",
  "drawbox=x=0:y=0:w=1920:h=80:color=0x111827@1:t=fill",
  "drawbox=x=0:y=79:w=1920:h=2:color=0x1F2937@1:t=fill",
  "drawtext=text='CLOUDPULSE':fontcolor=0x38BDF8:fontsize=32:x=60:y=24",
  "drawtext=text='Infrastructure Intelligence Platform':fontcolor=0x94A3B8:fontsize=22:x=300:y=30",
  "drawtext=text='prod-us-east-1 | Healthy':fontcolor=0x10B981:fontsize=20:x=1600:y=30",
  "drawbox=x=0:y=80:w=260:h=1000:color=0x0F172A@1:t=fill",
  "drawbox=x=259:y=80:w=2:h=1000:color=0x1F2937@1:t=fill",
  "drawtext=text='Overview':fontcolor=0x38BDF8:fontsize=22:x=40:y=130",
  "drawtext=text='Clusters':fontcolor=0x94A3B8:fontsize=20:x=40:y=180",
  "drawtext=text='Telemetry':fontcolor=0x94A3B8:fontsize=20:x=40:y=230",
  "drawtext=text='Alerts':fontcolor=0x94A3B8:fontsize=20:x=40:y=280",
  "drawtext=text='Settings':fontcolor=0x94A3B8:fontsize=20:x=40:y=330",
  "drawtext=text='Cluster Health & Fleet Telemetry':fontcolor=0xF8FAFC:fontsize=36:x=310:y=125",
  "drawtext=text='Real-time telemetry aggregated across 128 active nodes':fontcolor=0x94A3B8:fontsize=20:x=310:y=175",
  // Card 1
  "drawbox=x=310:y=220:w=360:h=180:color=0x1E293B@1:t=fill",
  "drawbox=x=310:y=220:w=360:h=180:color=0x3B82F6@0.4:t=2",
  "drawtext=text='ACTIVE NODES':fontcolor=0x94A3B8:fontsize=18:x=340:y=245",
  "drawtext=text='128 / 128':fontcolor=0x10B981:fontsize=44:x=340:y=285",
  "drawtext=text='100 pct capacity available':fontcolor=0x64748B:fontsize=16:x=340:y=350",
  // Card 2
  "drawbox=x=700:y=220:w=360:h=180:color=0x1E293B@1:t=fill",
  "drawbox=x=700:y=220:w=360:h=180:color=0x3B82F6@0.4:t=2",
  "drawtext=text='P99 LATENCY':fontcolor=0x94A3B8:fontsize=18:x=730:y=245",
  "drawtext=text='14.2 ms':fontcolor=0x38BDF8:fontsize=44:x=730:y=285",
  "drawtext=text='-2.1 ms from baseline':fontcolor=0x10B981:fontsize=16:x=730:y=350",
  // Card 3
  "drawbox=x=1090:y=220:w=360:h=180:color=0x1E293B@1:t=fill",
  "drawbox=x=1090:y=220:w=360:h=180:color=0x3B82F6@0.4:t=2",
  "drawtext=text='CPU UTILIZATION':fontcolor=0x94A3B8:fontsize=18:x=1120:y=245",
  "drawtext=text='41.8 pct':fontcolor=0x818CF8:fontsize=44:x=1120:y=285",
  "drawtext=text='Nominal operating threshold':fontcolor=0x64748B:fontsize=16:x=1120:y=350",
  // Card 4
  "drawbox=x=1480:y=220:w=360:h=180:color=0x1E293B@1:t=fill",
  "drawbox=x=1480:y=220:w=360:h=180:color=0x3B82F6@0.4:t=2",
  "drawtext=text='INGESTION FLOW':fontcolor=0x94A3B8:fontsize=18:x=1510:y=245",
  "drawtext=text='1.42 GB/s':fontcolor=0xF59E0B:fontsize=44:x=1510:y=285",
  "drawtext=text='Zero dropped packets':fontcolor=0x10B981:fontsize=16:x=1510:y=350",
  // Table
  "drawbox=x=310:y=440:w=1530:h=580:color=0x1E293B@1:t=fill",
  "drawbox=x=310:y=440:w=1530:h=580:color=0x3B82F6@0.3:t=2",
  "drawtext=text='Node Pool Status & Distributed Health Matrix':fontcolor=0xF8FAFC:fontsize=24:x=340:y=475",
  "drawbox=x=340:y=520:w=1470:h=40:color=0x111827@1:t=fill",
  "drawtext=text='POOL IDENTIFIER':fontcolor=0x94A3B8:fontsize=16:x=360:y=532",
  "drawtext=text='INSTANCE TYPE':fontcolor=0x94A3B8:fontsize=16:x=680:y=532",
  "drawtext=text='REPLICAS':fontcolor=0x94A3B8:fontsize=16:x=980:y=532",
  "drawtext=text='MEMORY':fontcolor=0x94A3B8:fontsize=16:x=1240:y=532",
  "drawtext=text='STATUS':fontcolor=0x94A3B8:fontsize=16:x=1560:y=532",
  // Rows
  "drawtext=text='pool-api-gateway-01':fontcolor=0xF1F5F9:fontsize=18:x=360:y=580",
  "drawtext=text='c6i.4xlarge':fontcolor=0x94A3B8:fontsize=18:x=680:y=580",
  "drawtext=text='32 nodes':fontcolor=0xF1F5F9:fontsize=18:x=980:y=580",
  "drawtext=text='24.6 / 64 GB (38 pct)':fontcolor=0x94A3B8:fontsize=18:x=1240:y=580",
  "drawtext=text='HEALTHY':fontcolor=0x10B981:fontsize=18:x=1560:y=580",
  "drawtext=text='pool-stream-processor-02':fontcolor=0xF1F5F9:fontsize=18:x=360:y=640",
  "drawtext=text='r6i.8xlarge':fontcolor=0x94A3B8:fontsize=18:x=680:y=640",
  "drawtext=text='48 nodes':fontcolor=0xF1F5F9:fontsize=18:x=980:y=640",
  "drawtext=text='182.1 / 256 GB (71 pct)':fontcolor=0x94A3B8:fontsize=18:x=1240:y=640",
  "drawtext=text='HEALTHY':fontcolor=0x10B981:fontsize=18:x=1560:y=640",
  "drawtext=text='pool-timeseries-db-03':fontcolor=0xF1F5F9:fontsize=18:x=360:y=700",
  "drawtext=text='i3en.6xlarge':fontcolor=0x94A3B8:fontsize=18:x=680:y=700",
  "drawtext=text='48 nodes':fontcolor=0xF1F5F9:fontsize=18:x=980:y=700",
  "drawtext=text='144.0 / 192 GB (75 pct)':fontcolor=0x94A3B8:fontsize=18:x=1240:y=700",
  "drawtext=text='HEALTHY':fontcolor=0x10B981:fontsize=18:x=1560:y=700",
].join(",");

console.log("Rendering cloudpulse_cluster_dashboard.png...");
const res1 = spawnSync("ffmpeg", [
  "-v", "error", "-y",
  "-f", "lavfi", "-i", dashFilter,
  "-frames:v", "1",
  "-update", "1",
  dashPng
], { encoding: "utf8" });

if (res1.status !== 0 || res1.stderr) {
  console.error("FFmpeg dash error:", res1.stderr);
}

// 2. Telemetry & Incident Metrics (Landscape 1920x1080)
const metricsFilter = [
  "color=c=0x0B0F19:s=1920x1080:d=1",
  "drawbox=x=0:y=0:w=1920:h=80:color=0x111827@1:t=fill",
  "drawbox=x=0:y=79:w=1920:h=2:color=0x1F2937@1:t=fill",
  "drawtext=text='CLOUDPULSE':fontcolor=0x38BDF8:fontsize=32:x=60:y=24",
  "drawtext=text='Telemetry & Ingestion Analytics':fontcolor=0x94A3B8:fontsize=22:x=300:y=30",
  "drawtext=text='Pipeline Status - Synchronized':fontcolor=0x10B981:fontsize=20:x=1520:y=30",
  "drawbox=x=0:y=80:w=260:h=1000:color=0x0F172A@1:t=fill",
  "drawbox=x=259:y=80:w=2:h=1000:color=0x1F2937@1:t=fill",
  "drawtext=text='Overview':fontcolor=0x94A3B8:fontsize=20:x=40:y=130",
  "drawtext=text='Clusters':fontcolor=0x94A3B8:fontsize=20:x=40:y=180",
  "drawtext=text='Telemetry':fontcolor=0x38BDF8:fontsize=22:x=40:y=230",
  "drawtext=text='Alerts':fontcolor=0x94A3B8:fontsize=20:x=40:y=280",
  "drawtext=text='Settings':fontcolor=0x94A3B8:fontsize=20:x=40:y=330",
  "drawtext=text='End-to-End Pipeline Latency & Telemetry Events':fontcolor=0xF8FAFC:fontsize=36:x=310:y=125",
  "drawtext=text='Streaming 450,000 events/sec through Kafka event backbone':fontcolor=0x94A3B8:fontsize=20:x=310:y=175",
  // Cards
  "drawbox=x=310:y=220:w=480:h=180:color=0x1E293B@1:t=fill",
  "drawbox=x=310:y=220:w=480:h=180:color=0x10B981@0.4:t=2",
  "drawtext=text='INGESTION RATE':fontcolor=0x94A3B8:fontsize=18:x=340:y=245",
  "drawtext=text='450,000 evt/s':fontcolor=0x10B981:fontsize=44:x=340:y=285",
  "drawtext=text='Sustained throughput under peak load':fontcolor=0x64748B:fontsize=16:x=340:y=350",
  "drawbox=x=830:y=220:w=480:h=180:color=0x1E293B@1:t=fill",
  "drawbox=x=830:y=220:w=480:h=180:color=0x3B82F6@0.4:t=2",
  "drawtext=text='PIPELINE BUFFER LAG':fontcolor=0x94A3B8:fontsize=18:x=860:y=245",
  "drawtext=text='18 ms':fontcolor=0x38BDF8:fontsize=44:x=860:y=285",
  "drawtext=text='Sub-20ms SLA guaranteed':fontcolor=0x10B981:fontsize=16:x=860:y=350",
  "drawbox=x=1350:y=220:w=490:h=180:color=0x1E293B@1:t=fill",
  "drawbox=x=1350:y=220:w=490:h=180:color=0x8B5CF6@0.4:t=2",
  "drawtext=text='ANOMALY DETECTION':fontcolor=0x94A3B8:fontsize=18:x=1380:y=245",
  "drawtext=text='0 Active Outliers':fontcolor=0x818CF8:fontsize=44:x=1380:y=285",
  "drawtext=text='100 pct telemetry verified':fontcolor=0x10B981:fontsize=16:x=1380:y=350",
  // Table
  "drawbox=x=310:y=440:w=1530:h=580:color=0x1E293B@1:t=fill",
  "drawbox=x=310:y=440:w=1530:h=580:color=0x10B981@0.3:t=2",
  "drawtext=text='Real-time Ingestion Stream Log':fontcolor=0xF8FAFC:fontsize=24:x=340:y=475",
  "drawbox=x=340:y=520:w=1470:h=40:color=0x111827@1:t=fill",
  "drawtext=text='TIMESTAMP':fontcolor=0x94A3B8:fontsize=16:x=360:y=532",
  "drawtext=text='EVENT SOURCE':fontcolor=0x94A3B8:fontsize=16:x=680:y=532",
  "drawtext=text='TOPIC':fontcolor=0x94A3B8:fontsize=16:x=980:y=532",
  "drawtext=text='PAYLOAD SIZE':fontcolor=0x94A3B8:fontsize=16:x=1240:y=532",
  "drawtext=text='STATUS':fontcolor=0x94A3B8:fontsize=16:x=1560:y=532",
  // Rows
  "drawtext=text='2026-10-17 19-55-01.102':fontcolor=0xF1F5F9:fontsize=18:x=360:y=580",
  "drawtext=text='envoy-proxy-mesh-04':fontcolor=0x94A3B8:fontsize=18:x=680:y=580",
  "drawtext=text='telemetry.http.latency':fontcolor=0xF1F5F9:fontsize=18:x=980:y=580",
  "drawtext=text='1.2 KB':fontcolor=0x94A3B8:fontsize=18:x=1240:y=580",
  "drawtext=text='INGESTED':fontcolor=0x10B981:fontsize=18:x=1560:y=580",
  "drawtext=text='2026-10-17 19-55-01.104':fontcolor=0xF1F5F9:fontsize=18:x=360:y=640",
  "drawtext=text='k8s-kubelet-node-12':fontcolor=0x94A3B8:fontsize=18:x=680:y=640",
  "drawtext=text='telemetry.host.cpu':fontcolor=0xF1F5F9:fontsize=18:x=980:y=640",
  "drawtext=text='3.8 KB':fontcolor=0x94A3B8:fontsize=18:x=1240:y=640",
  "drawtext=text='INGESTED':fontcolor=0x10B981:fontsize=18:x=1560:y=640",
  "drawtext=text='2026-10-17 19-55-01.107':fontcolor=0xF1F5F9:fontsize=18:x=360:y=700",
  "drawtext=text='postgres-replica-01':fontcolor=0x94A3B8:fontsize=18:x=680:y=700",
  "drawtext=text='telemetry.db.queries':fontcolor=0xF1F5F9:fontsize=18:x=980:y=700",
  "drawtext=text='8.4 KB':fontcolor=0x94A3B8:fontsize=18:x=1240:y=700",
  "drawtext=text='INGESTED':fontcolor=0x10B981:fontsize=18:x=1560:y=700",
].join(",");

console.log("Rendering cloudpulse_telemetry_metrics.png...");
const res2 = spawnSync("ffmpeg", [
  "-v", "error", "-y",
  "-f", "lavfi", "-i", metricsFilter,
  "-frames:v", "1",
  "-update", "1",
  metricsPng
], { encoding: "utf8" });

if (res2.status !== 0 || res2.stderr) {
  console.error("FFmpeg metrics error:", res2.stderr);
}

// 3. Portrait Mobile Dashboard (1080x1920)
const mobDashPng = path.join(outDir, "cloudpulse_mobile_dashboard.png");
const mobDashFilter = [
  "color=c=0x0B0F19:s=1080x1920:d=1",
  // Top header
  "drawbox=x=0:y=0:w=1080:h=120:color=0x111827@1:t=fill",
  "drawtext=text='CLOUDPULSE MOBILE':fontcolor=0x38BDF8:fontsize=36:x=50:y=40",
  "drawtext=text='prod-us-east-1':fontcolor=0x10B981:fontsize=24:x=850:y=45",
  "drawtext=text='Cluster Fleet Health':fontcolor=0xF8FAFC:fontsize=48:x=50:y=180",
  "drawtext=text='128 Active Compute Nodes':fontcolor=0x94A3B8:fontsize=28:x=50:y=245",
  // Cards
  "drawbox=x=50:y=310:w=980:h=220:color=0x1E293B@1:t=fill",
  "drawbox=x=50:y=310:w=980:h=220:color=0x3B82F6@0.4:t=3",
  "drawtext=text='ACTIVE CLUSTER NODES':fontcolor=0x94A3B8:fontsize=22:x=90:y=345",
  "drawtext=text='128 / 128':fontcolor=0x10B981:fontsize=56:x=90:y=395",
  "drawtext=text='100 pct capacity online':fontcolor=0x64748B:fontsize=22:x=90:y=475",
  // Card 2
  "drawbox=x=50:y=560:w=980:h=220:color=0x1E293B@1:t=fill",
  "drawbox=x=50:y=560:w=980:h=220:color=0x38BDF8@0.4:t=3",
  "drawtext=text='P99 NETWORK LATENCY':fontcolor=0x94A3B8:fontsize=22:x=90:y=595",
  "drawtext=text='14.2 ms':fontcolor=0x38BDF8:fontsize=56:x=90:y=645",
  "drawtext=text='-2.1 ms below SLA':fontcolor=0x10B981:fontsize=22:x=90:y=725",
  // Card 3
  "drawbox=x=50:y=810:w=980:h=220:color=0x1E293B@1:t=fill",
  "drawbox=x=50:y=810:w=980:h=220:color=0x818CF8@0.4:t=3",
  "drawtext=text='INGESTION FLOW RATE':fontcolor=0x94A3B8:fontsize=22:x=90:y=845",
  "drawtext=text='1.42 GB/s':fontcolor=0xF59E0B:fontsize=56:x=90:y=895",
  "drawtext=text='Zero packet drop':fontcolor=0x10B981:fontsize=22:x=90:y=975",
  // Card 4
  "drawbox=x=50:y=1060:w=980:h=780:color=0x1E293B@1:t=fill",
  "drawbox=x=50:y=1060:w=980:h=780:color=0x10B981@0.3:t=3",
  "drawtext=text='Node Status Matrix':fontcolor=0xF8FAFC:fontsize=32:x=90:y=1105",
  "drawtext=text='pool-api-gateway (32 nodes) - HEALTHY':fontcolor=0x10B981:fontsize=26:x=90:y=1180",
  "drawtext=text='pool-stream-processor (48 nodes) - HEALTHY':fontcolor=0x10B981:fontsize=26:x=90:y=1260",
  "drawtext=text='pool-timeseries-db (48 nodes) - HEALTHY':fontcolor=0x10B981:fontsize=26:x=90:y=1340",
].join(",");

console.log("Rendering cloudpulse_mobile_dashboard.png...");
spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", mobDashFilter, "-frames:v", "1", "-update", "1", mobDashPng]);

// 4. Portrait Mobile Telemetry (1080x1920)
const mobTelemPng = path.join(outDir, "cloudpulse_mobile_telemetry.png");
const mobTelemFilter = [
  "color=c=0x0B0F19:s=1080x1920:d=1",
  "drawbox=x=0:y=0:w=1080:h=120:color=0x111827@1:t=fill",
  "drawtext=text='CLOUDPULSE MOBILE':fontcolor=0x38BDF8:fontsize=36:x=50:y=40",
  "drawtext=text='Telemetry Stream':fontcolor=0x10B981:fontsize=24:x=850:y=45",
  "drawtext=text='Pipeline Stream Analytics':fontcolor=0xF8FAFC:fontsize=48:x=50:y=180",
  "drawtext=text='450,000 Ingested Events/sec':fontcolor=0x94A3B8:fontsize=28:x=50:y=245",
  // Cards
  "drawbox=x=50:y=310:w=980:h=220:color=0x1E293B@1:t=fill",
  "drawbox=x=50:y=310:w=980:h=220:color=0x10B981@0.4:t=3",
  "drawtext=text='INGESTION EVENT RATE':fontcolor=0x94A3B8:fontsize=22:x=90:y=345",
  "drawtext=text='450,000 evt/s':fontcolor=0x10B981:fontsize=56:x=90:y=395",
  "drawtext=text='Peak throughput verified':fontcolor=0x64748B:fontsize=22:x=90:y=475",
  // Card 2
  "drawbox=x=50:y=560:w=980:h=220:color=0x1E293B@1:t=fill",
  "drawbox=x=50:y=560:w=980:h=220:color=0x38BDF8@0.4:t=3",
  "drawtext=text='PIPELINE BUFFER LAG':fontcolor=0x94A3B8:fontsize=22:x=90:y=595",
  "drawtext=text='18 ms':fontcolor=0x38BDF8:fontsize=56:x=90:y=645",
  "drawtext=text='Sub-20ms guarantee':fontcolor=0x10B981:fontsize=22:x=90:y=725",
  // Card 3
  "drawbox=x=50:y=810:w=980:h=220:color=0x1E293B@1:t=fill",
  "drawbox=x=50:y=810:w=980:h=220:color=0x8B5CF6@0.4:t=3",
  "drawtext=text='ACTIVE INCIDENTS':fontcolor=0x94A3B8:fontsize=22:x=90:y=845",
  "drawtext=text='0 Active Outliers':fontcolor=0x818CF8:fontsize=56:x=90:y=895",
  "drawtext=text='100 pct nominal':fontcolor=0x10B981:fontsize=22:x=90:y=975",
  // Logs
  "drawbox=x=50:y=1060:w=980:h=780:color=0x1E293B@1:t=fill",
  "drawbox=x=50:y=1060:w=980:h=780:color=0x38BDF8@0.3:t=3",
  "drawtext=text='Ingestion Event Feed':fontcolor=0xF8FAFC:fontsize=32:x=90:y=1105",
  "drawtext=text='envoy-proxy-mesh-04 [latency] - INGESTED':fontcolor=0x10B981:fontsize=24:x=90:y=1180",
  "drawtext=text='k8s-kubelet-node-12 [cpu] - INGESTED':fontcolor=0x10B981:fontsize=24:x=90:y=1260",
  "drawtext=text='postgres-replica-01 [queries] - INGESTED':fontcolor=0x10B981:fontsize=24:x=90:y=1340",
].join(",");

console.log("Rendering cloudpulse_mobile_telemetry.png...");
spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", mobTelemFilter, "-frames:v", "1", "-update", "1", mobTelemPng]);

function getSha256(file) {
  const buf = fs.readFileSync(file);
  return createHash("sha256").update(buf).digest("hex");
}

const sha1 = getSha256(dashPng);
const sha2 = getSha256(metricsPng);

console.log(`Generated successfully:
  - ${dashPng} (sha256: ${sha1}, size: ${fs.statSync(dashPng).size} bytes)
  - ${metricsPng} (sha256: ${sha2}, size: ${fs.statSync(metricsPng).size} bytes)`);

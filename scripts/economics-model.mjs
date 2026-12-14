// Recomputable scenario model; all values are assumptions except published tariffs.
// Tariffs verified with HTTP GET on 2026-12-11; see docs/evidence/2026-12-11/.
export const scenarios = [
  { name: 'Low', tasksPerDay: 1, activeSeconds: 3, idleSeconds: 2 },
  { name: 'Medium', tasksPerDay: 3, activeSeconds: 10, idleSeconds: 20 },
  { name: 'High', tasksPerDay: 5, activeSeconds: 30, idleSeconds: 90 },
];
export const billingScope = {
  cohorts: '100,000 and 1,000,000 free DAU',
  e2bRegion: 'public rate table is not split by region',
  e2bOneTimeCreditUsdNotDeducted: 100,
  e2bPublicProConcurrencyCeiling: 1100,
  modalContainerRegion: 'unspecified; base multiplier 1',
  modalExplicitRegionMultipliers: { broad: 1.15, narrow: 1.75 },
  modalMinimumReservation: { physicalCores: 0.125, memoryMiB: 128 },
  modalMonthlyCreditsUsdNotDeducted: { Starter: 30, Team: 100 },
  awsExample: 'US East (N. Virginia), Linux/x86',
};
export const tariffs = {
  e2b: { vcpuSecond: 0.000014, gibSecond: 0.0000045 },
  modal: { physicalCoreSecond: 0.00003942, gibSecond: 0.00000667 },
  fargate: { vcpuSecond: 0.000011244, gibSecond: 0.000001235, minimumSeconds: 60 },
  cloudflare: { vcpuSecond: 0.000020, gibSecond: 0.0000025, gbDiskSecond: 0.00000007 },
};
export function calculate(dau, scenario) {
  const { tasksPerDay: k, activeSeconds: a, idleSeconds: i } = scenario;
  const tasks = dau * 30 * k;
  const lifetime = a + i; // a includes any billed startup; no extra startup assumption.
  const e2b = tasks * lifetime * (tariffs.e2b.vcpuSecond + tariffs.e2b.gibSecond);
  // Mean CPU: 0.5 physical core while active, 0.125 floor while idle.
  // Mean resident memory: 1 GiB throughout. No 0.5-core reservation.
  const modal = tasks * (tariffs.modal.physicalCoreSecond * (0.5 * a + 0.125 * i)
    + tariffs.modal.gibSecond * lifetime);
  // Linux/x86, US East (N. Virginia), 1 vCPU / 2 GiB, no paid extra storage.
  const fargate = tasks * Math.max(tariffs.fargate.minimumSeconds, Math.ceil(lifetime))
    * (tariffs.fargate.vcpuSecond + 2 * tariffs.fargate.gibSecond);
  // standard-2: 1 vCPU / 6 GiB / 12 GB disk. CPU idle assumed zero.
  const cloudflare = tasks * (tariffs.cloudflare.vcpuSecond * a
    + (6 * tariffs.cloudflare.gibSecond + 12 * tariffs.cloudflare.gbDiskSecond) * lifetime);
  // Assumed one dynamic relay request per task, 5 CPU ms each, one dedicated paid account.
  const relayRequests = tasks;
  const edge = 5 + Math.max(0, relayRequests - 10e6) / 1e6 * 0.30
    + Math.max(0, relayRequests * 5 - 30e6) / 1e6 * 0.02;
  return { dau, scenario: scenario.name, tasks, sandboxSeconds: tasks * lifetime,
    averageLiveSandboxes: tasks * lifetime / (30 * 86400),
    e2b, modal, fargate, cloudflare, locusSandbox: 0, locusIllustrativeEdge: edge };
}
const rows = [100000, 1000000].flatMap(dau => scenarios.map(s => calculate(dau, s)));
const money = n => Number(n.toFixed(8)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
if (process.argv.includes('--json')) console.log(JSON.stringify({ verifiedDate: '2026-12-11', billingScope, scenarios, tariffs, rows }, null, 2));
else {
  console.log('| DAU | Scenario | Tasks/month | E2B | Modal Sandbox | Fargate | CF Containers | Locus sandbox | Locus edge (assumed) |');
  console.log('| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of rows) console.log('| ' + [r.dau.toLocaleString('en-US'), r.scenario, r.tasks.toLocaleString('en-US'),
    ...[r.e2b, r.modal, r.fargate, r.cloudflare, r.locusSandbox, r.locusIllustrativeEdge].map(v => '$' + money(v))].join(' | ') + ' |');
}

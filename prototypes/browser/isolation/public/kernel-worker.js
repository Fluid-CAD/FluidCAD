// The raw threaded kernel in a worker, for what the engine worker's protocol
// cannot ask: the same mesh on a chosen number of threads.
import './shared-memory.js';
import './count-pthreads.js';
import initOpenCascade from '/engine/ocjs/index.js';

let oc;
let shape;

function build() {
  const builder = new oc.BRep_Builder();
  const compound = new oc.TopoDS_Compound();
  builder.MakeCompound(compound);
  for (let i = 0; i < 48; i++) {
    const at = new oc.gp_Ax2(new oc.gp_Pnt(i * 40, 0, 0), new oc.gp_Dir(0, 0, 1));
    builder.Add(compound, new oc.BRepPrimAPI_MakeTorus(at, 12, 5).Shape());
  }
  return compound;
}

function mesh(threads, deflection = 0.06, angle = 0.3) {
  const pool = oc.OSD_ThreadPool.DefaultPool();
  pool.SetNbDefaultThreadsToLaunch(Math.min(threads, pool.NbThreads()));
  oc.BRepTools.Clean(shape, true);
  const t0 = performance.now();
  new oc.BRepMesh_IncrementalMesh(shape, deflection, false, angle, threads > 1).delete();
  const ms = Math.round(performance.now() - t0);
  const poolThreads = pool.NbThreads();
  pool.delete();
  return { ms, poolThreads, meshed: oc.BRepTools.Triangulation(shape, 1, false) };
}

self.addEventListener('message', ({ data }) => {
  try {
    if (data.type === 'mesh') {
      self.postMessage({ type: 'meshed', threads: data.threads, ...mesh(data.threads) });
    } else if (data.type === 'close-pool') {
      const pool = oc.OSD_ThreadPool.DefaultPool();
      pool.Init(1); // Init(0) means "as many as the CPUs"
      self.postMessage({ type: 'pool-closed', left: pool.NbThreads() });
      pool.delete();
    } else if (data.type === 'long') {
      // One kernel call of a minute or so: what a user cancels.
      navigator.locks.request('kernel-in-a-long-call', () => new Promise(() => {})).catch(() => {});
      setTimeout(() => mesh(data.threads, 0.003, 0.04), 100);
    } else if (data.type === 'spin') {
      // Short calls without end: the kernel at work when the page terminates it.
      for (;;) {
        mesh(8);
      }
    }
  } catch (error) {
    self.postMessage({ type: 'failed', message: String(error?.message ?? error) });
  }
});

try {
  const t0 = performance.now();
  const size = Number(new URL(self.location.href).searchParams.get('pool')) || Math.min(navigator.hardwareConcurrency, 8);
  oc = await initOpenCascade({ pthreadPoolSize: size });
  shape = build();
  self.postMessage({ type: 'ready', ms: Math.round(performance.now() - t0), poolSize: size });
} catch (error) {
  self.postMessage({ type: 'failed', message: String(error?.message ?? error) });
}

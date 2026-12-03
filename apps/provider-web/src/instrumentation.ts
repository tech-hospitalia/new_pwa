/** D-51 (6): refuse to start with an unsafe BFF→API configuration (fail closed, ADR-0014 E-3). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { assertBffConfig } = await import('@hl/web-bff/config');
  try {
    assertBffConfig(process.env);
  } catch (e) {
    // Exit rather than serve 500s: the container restarts visibly and never joins the load balancer.
    console.error(JSON.stringify({ level: 'error', event: 'bff_config_invalid', message: (e as Error).message }));
    process.exit(1);
  }
}

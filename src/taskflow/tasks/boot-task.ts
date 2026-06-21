import type { BootOutput } from '../contracts/boot-contract';

export async function runBootTask(): Promise<BootOutput> {
	// later: more checks (env, config, etc.)
	return { ok: true };
}

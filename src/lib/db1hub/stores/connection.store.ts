// 🔍 SEARCH: db1hub connection store - active connection profile
import { writable } from 'svelte/store';
import type { ConnectionProfile } from '../types/db1hub.types';

export const activeConnection = writable<ConnectionProfile | null>(null);
export const connections = writable<ConnectionProfile[]>([]);
// 🔍 SEARCH: latencyMs per active connection — updated on each ping
export const activeLatencyMs = writable<number | null>(null);

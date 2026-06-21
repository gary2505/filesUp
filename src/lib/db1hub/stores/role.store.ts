// 🔍 SEARCH: db1hub role store - active role and role switching
import { writable } from 'svelte/store';
import type { Role } from '../types/db1hub.types';
import { applyRoleDefaults } from './panel-layout.store';

export const activeRole = writable<Role>('expert');

export function setRole(role: Role) {
	activeRole.set(role);
	applyRoleDefaults(role);
}

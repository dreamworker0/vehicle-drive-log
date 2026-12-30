/**
 * 기관 관리자 시작 안내(체크 목록)의 진행 상태와 표시 조건.
 *
 * 예전 안내는 1단계의 [차량 등록하러 가기]를 누르는 순간 '닫음'으로 저장되고, 차량이 1대라도 있으면
 * 다시 뜨지 않았다 — 그래서 직원 초대 단계를 본 적 없이 멈춘 기관이 많았다(2026-12-30 조사).
 * 지금은 세 가지가 모두 끝나거나 관리자가 직접 닫을 때까지 남는다.
 */
import type { User } from '../types/user';

export interface SetupProgress {
    hasVehicle: boolean;
    /** 관리자 말고 쓸 수 있는 직원이 1명 이상 합류했는가 */
    hasStaff: boolean;
    hasDriveLog: boolean;
}

/** 기관별로 기억한다. 옛 키(admin-onboarding-dismissed)는 닫지 않은 사람에게도 저장돼 있어 이어받지 않는다. */
const dismissedKey = (orgId: string) => `admin-setup-checklist-dismissed:${orgId}`;

export function getSetupProgress(
    vehicleCount: number,
    members: Pick<User, 'role' | 'status'>[],
    driveLogCount: number,
): SetupProgress {
    const activeMembers = members.filter(m => m.role !== 'superAdmin' && m.status !== 'disabled');
    return {
        hasVehicle: vehicleCount > 0,
        hasStaff: activeMembers.length > 1,
        hasDriveLog: driveLogCount > 0,
    };
}

export function isSetupComplete(p: SetupProgress): boolean {
    return p.hasVehicle && p.hasStaff && p.hasDriveLog;
}

export function isSetupChecklistDismissed(orgId: string): boolean {
    try {
        return localStorage.getItem(dismissedKey(orgId)) === 'true';
    } catch {
        return false;
    }
}

export function dismissSetupChecklist(orgId: string): void {
    try { localStorage.setItem(dismissedKey(orgId), 'true'); } catch { /* 저장을 못 쓰는 환경은 이번 화면에서만 닫힌다 */ }
}

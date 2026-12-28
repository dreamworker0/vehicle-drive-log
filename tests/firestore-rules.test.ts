// @vitest-environment node
import { assertFails, assertSucceeds, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { describe, it, beforeAll, afterAll, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

// Firebase 에뮬레이터 프로젝트 ID — demo- 접두사는 에뮬레이터 전용(실제 프로젝트에 닿지 않음)임을 보장한다
const PROJECT_ID = 'demo-vehicle-log';

let testEnv: RulesTestEnvironment;

describe('Firestore Security Rules for Multi-Tenant Isolation', () => {
  beforeAll(async () => {
    // 에뮬레이터 환경 초기화 (firestore.rules 읽어오기)
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8'),
        host: '127.0.0.1',
        port: 8080,
      },
    });
  });

  beforeEach(async () => {
    // 각 테스트 단위마다 Firestore 초기화
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    // 모든 테스트가 끝나면 리소스 정리
    await testEnv.cleanup();
  });

  // Mock Contexts
  const setupContext = (uid: string, token: Record<string, unknown>) => testEnv.authenticatedContext(uid, token);
  const _unauthContext = () => testEnv.unauthenticatedContext();
  // 운행일지 시각은 '오늘 기준 며칠 전'으로 심는다 — 고정 날짜는 시간이 지나면 수정 잠금(61일)에 걸려
  // 잠금과 무관한 테스트가 어느 날 갑자기 깨진다.
  const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

  // 기대 동작 표 #3(허용 대조군) · #4(거부) · #5
  it('1. 타 조직 데이터 접근 공격 (Tenant Isolation)', async () => {
    // given: 조직 A의 자동차가 존재함 (관리자가 생성했다고 가정하는 편의를 위해 내부 어드민 룰을 통과하는 셋업)
    // withSecurityRulesDisabled를 사용하면 Rules를 우회하여 초기 데이터를 세팅할 수 있습니다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('vehicles').doc('vehicle_B').set({
        organizationId: 'org-B',
        plateNumber: '11가1111',
      });
      await db.collection('driveLogs').doc('log_B').set({
        organizationId: 'org-B',
        vehicleId: 'vehicle_B',
        driverUid: 'user_B',
        purpose: '외근',
      });
    });

    // when & then: org-A 멤버가 org-B 데이터에 읽기/수정을 시도
    const orgAMemberDb = setupContext('user_A', { role: 'member', orgId: 'org-A' }).firestore();

    // org-B의 차량 조회
    const vehicleReadPromise = orgAMemberDb.collection('vehicles').doc('vehicle_B').get();
    await assertFails(vehicleReadPromise);

    // org-B의 운행일지 조회
    const logReadPromise = orgAMemberDb.collection('driveLogs').doc('log_B').get();
    await assertFails(logReadPromise);

    // org-B에 기습적으로 운행일지 기록 — 필수 필드를 다 갖춰 **기관 조건 하나만** 걸리게 한다.
    // (예전 payload는 createdByUid가 빠져 hasAll에서 먼저 거부돼, 기관 격리를 지워도 초록이었다)
    const logPayload = {
      vehicleId: 'vehicle_B',
      driverUid: 'user_A',
      createdByUid: 'user_A',
      purpose: '타 조직으로 비용 떠넘기기',
    };
    await assertFails(orgAMemberDb.collection('driveLogs').doc('evil_log').set({ ...logPayload, organizationId: 'org-B' }));
    // 대조군: 같은 payload를 내 기관으로 쓰면 통과한다 — 위 거부가 기관 조건 때문임을 보증한다
    await assertSucceeds(orgAMemberDb.collection('driveLogs').doc('own_log').set({ ...logPayload, organizationId: 'org-A' }));
  });

  // 기대 동작 표 #9(삭제) · #10 · #13
  it('2. 권한 상승 공격 (Privilege Escalation)', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('vehicles').doc('vehicle_A').set({
        organizationId: 'org-A',
        plateNumber: '22나2222',
        currentKm: 1000,
      });
      // 본인 문서를 심어 둔다 — 없으면 update가 "없는 문서"로 실패해 role 차단을 검증하지 못한다
      await db.collection('users').doc('user_A').set({
        email: 'a@example.com', name: '직원A', role: 'employee', organizationId: 'org-A',
      });
      await db.collection('users').doc('user_A2').set({
        email: 'a2@example.com', name: '직원A2', role: 'employee', organizationId: 'org-A',
      });
    });

    const orgAMemberDb = setupContext('user_A', { role: 'employee', orgId: 'org-A' }).firestore();
    const orgAAdminDb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();

    // 일반 멤버가 차량 삭제 시도
    const vehicleDelPromise = orgAMemberDb.collection('vehicles').doc('vehicle_A').delete();
    await assertFails(vehicleDelPromise);

    // 일반 멤버가 자기 계정 role을 강제로 관리자로 변경 시도 (`users/{uid}` 수정 제약)
    await assertFails(orgAMemberDb.collection('users').doc('user_A').update({ role: 'admin' }));
    // 대조군: 같은 문서의 다른 필드는 본인이 고칠 수 있다 — 위 거부가 role 때문임을 보증한다
    await assertSucceeds(orgAMemberDb.collection('users').doc('user_A').update({ phone: '010-0000-0000' }));

    // 기관관리자도 superAdmin은 부여할 수 없다 (rules users update — 관리자 분기)
    await assertFails(orgAAdminDb.collection('users').doc('user_A2').update({ role: 'superAdmin' }));
    await assertSucceeds(orgAAdminDb.collection('users').doc('user_A2').update({ role: 'admin' }));
  });

  // 기대 동작 표 #6a · #9(currentKm)
  it('3. 데이터 주입 공격 (driverUid 속이기 및 주행거리 역행)', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('vehicles').doc('vehicle_A').set({
        organizationId: 'org-A',
        plateNumber: '22나2222',
        currentKm: 5000,
      });
    });

    const orgAMemberDb = setupContext('user_A', { role: 'member', orgId: 'org-A' }).firestore();

    // 작성자(createdByUid)를 타인으로 위조해 운행일지 생성 시도 → 차단
    // (driverUid는 대표 운전자로 타인 지정이 허용되지만, 작성자 위조는 금지)
    const spoofedLogWrite = orgAMemberDb.collection('driveLogs').doc('log_spoof').set({
      organizationId: 'org-A',
      vehicleId: 'vehicle_A',
      driverUid: 'user_A',
      createdByUid: 'user_B_boss', // 작성자 위조
      purpose: '몰래 쓴 내역',
    });
    await assertFails(spoofedLogWrite);

    // 차량의 주행거리를 이전으로 돌려버림 (조작)
    const rewindKm = orgAMemberDb.collection('vehicles').doc('vehicle_A').update({
      currentKm: 3000, // 기존 5000에서 감소
    });
    await assertFails(rewindKm);

    // 증가도 막는다(2026-10-14 감사) — 누적 km는 서버 트리거가 소유한다. 예전에는 직원 누구나
    // 상한 없이·기록 없이 부풀릴 수 있었고, 감소가 막혀 있어 스스로 복구되지도 않았다.
    await assertFails(orgAMemberDb.collection('vehicles').doc('vehicle_A').update({ currentKm: 5100 }));
    await assertFails(orgAMemberDb.collection('vehicles').doc('vehicle_A').update({ currentKm: 9999999 }));

    // 관리자의 정정(차량 관리 화면)은 그대로 허용
    const orgAAdminDb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    await assertSucceeds(orgAAdminDb.collection('vehicles').doc('vehicle_A').update({ currentKm: 5100 }));
  });
  
  it('4. 관리자의 정상 오퍼레이션 허용', async () => {
    const orgAAdminDb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();

    // 새 차량 등록 성공 여부
    const newVehicle = orgAAdminDb.collection('vehicles').doc('vehicle_new').set({
      organizationId: 'org-A',
      plateNumber: '111가1111',
      currentKm: 0
    });
    await assertSucceeds(newVehicle);
  });

  // 기대 동작 표 #17 · #18a
  it('5. 예약(reservations) 조직 격리 및 명의 위조 차단', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('reservations').doc('res_B').set({
        organizationId: 'org-B',
        vehicleId: 'vehicle_B',
        reservedByUid: 'user_B',
      });
    });

    const orgAMemberDb = setupContext('user_A', { role: 'member', orgId: 'org-A' }).firestore();

    // 타 조직 예약 조회 차단
    await assertFails(orgAMemberDb.collection('reservations').doc('res_B').get());

    // 타 조직으로 예약 생성 차단
    await assertFails(orgAMemberDb.collection('reservations').doc('res_evil').set({
      organizationId: 'org-B',
      vehicleId: 'vehicle_B',
      reservedByUid: 'user_A',
    }));

    // 타인 명의(reservedByUid 위조) 예약 생성 차단
    await assertFails(orgAMemberDb.collection('reservations').doc('res_spoof').set({
      organizationId: 'org-A',
      vehicleId: 'vehicle_A',
      reservedByUid: 'user_B',
    }));

    // 예약 생성은 createReservationSafe(콜러블) 전용 — 클라이언트 직접 생성은 본인 조직·본인
    // 명의여도 차단(allowedUserIds·중복·승인 검증 우회 방지, 2026-07-10 감사 #5)
    await assertFails(orgAMemberDb.collection('reservations').doc('res_ok').set({
      organizationId: 'org-A',
      vehicleId: 'vehicle_A',
      reservedByUid: 'user_A',
    }));
  });

  // 기대 동작 표 #18b · #18c
  it('5-1. 예약 소유자의 pending→reserved 자가 승인 차단, 취소/완료는 허용', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('reservations').doc('res_pending').set({
        organizationId: 'org-A', vehicleId: 'vehicle_A', reservedByUid: 'user_A', status: 'pending',
      });
      await db.collection('reservations').doc('res_reserved').set({
        organizationId: 'org-A', vehicleId: 'vehicle_A', reservedByUid: 'user_A', status: 'reserved',
      });
    });

    const orgAMemberDb = setupContext('user_A', { role: 'employee', orgId: 'org-A' }).firestore();

    // 소유자가 승인 대기(pending)를 스스로 확정(reserved)으로 바꾸는 자가 승인 → 차단
    await assertFails(orgAMemberDb.collection('reservations').doc('res_pending').update({ status: 'reserved' }));

    // 소유자가 자기 예약을 취소하는 것은 허용
    await assertSucceeds(orgAMemberDb.collection('reservations').doc('res_pending').update({ status: 'cancelled' }));

    // 소유자가 운행 종료(reserved→completed)하는 것은 허용
    await assertSucceeds(orgAMemberDb.collection('reservations').doc('res_reserved').update({ status: 'completed' }));

    // admin은 승인(pending→reserved) 허용
    const adminADb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    await assertSucceeds(adminADb.collection('reservations').doc('res_reserved').update({ status: 'reserved', reservedByName: 'x' }));
  });

  it('5-1a. 운행을 마친 예약(completed)은 소유자도 기관 관리자도 취소로 돌리지 못한다 (궁동 건의, 2026-12-10)', async () => {
    // 취소하면 운행일지는 남고 예약만 사라져 기록이 어긋나고 캘린더 일정까지 지워진다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('reservations').doc('res_done').set({
        organizationId: 'org-A', vehicleId: 'vehicle_A', reservedByUid: 'user_A', status: 'completed', purpose: '출장',
      });
    });

    const ownerDb = setupContext('user_A', { role: 'employee', orgId: 'org-A' }).firestore();
    const adminADb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const superDb = setupContext('super_1', { role: 'superAdmin' }).firestore();

    await assertFails(ownerDb.collection('reservations').doc('res_done').update({ status: 'cancelled' }));
    await assertFails(adminADb.collection('reservations').doc('res_done').update({ status: 'cancelled' }));
    // 목적·동승자 같은 정보 수정은 그대로 열려 있다
    await assertSucceeds(ownerDb.collection('reservations').doc('res_done').update({ purpose: '회의' }));
    // 잘못 연결된 기록을 바로잡는 운영자 경로는 남긴다
    await assertSucceeds(superDb.collection('reservations').doc('res_done').update({ status: 'cancelled' }));
  });

  it('5-1c. 소유자는 승인 대기·취소·반려 예약을 스스로 완료로 올리지 못한다 (2026-12-13 보안 점검 보통 5)', async () => {
    // 완료 예약은 겹침 검사에서 실제 시각으로 본다 — 대기 예약을 '완료, 00:00~23:59'로 올리면
    // 승인 없이 그날 차량을 종일 막을 수 있었다. 운행 종료(예약됨·운행 중 → 완료)는 그대로 열어 둔다.
    const base = { organizationId: 'org-A', vehicleId: 'vehicle_A', reservedByUid: 'user_A' };
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      for (const status of ['pending', 'cancelled', 'rejected', 'reserved', 'in_progress']) {
        await db.collection('reservations').doc(`res_${status}`).set({ ...base, status });
      }
    });

    const ownerDb = setupContext('user_A', { role: 'employee', orgId: 'org-A' }).firestore();
    const toCompleted = { status: 'completed', actualStartTime: '00:00', actualEndTime: '23:59' };
    for (const status of ['pending', 'cancelled', 'rejected']) {
      await assertFails(ownerDb.collection('reservations').doc(`res_${status}`).update(toCompleted));
    }
    for (const status of ['reserved', 'in_progress']) {
      await assertSucceeds(ownerDb.collection('reservations').doc(`res_${status}`).update(toCompleted));
    }
    // 관리자는 지금처럼 바꿀 수 있다
    const adminADb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    await assertSucceeds(adminADb.collection('reservations').doc('res_pending').update({ status: 'completed' }));
  });

  // 기대 동작 표 #18b · #18c
  it('5-1b. 예약 소유자는 일정·차량·그룹을 직접 바꾸지 못한다 — 수정 콜러블 전용 (2026-10-03 감사 발견 1)', async () => {
    // 직접 쓰기가 열려 있던 동안은 승인된 예약을 다른 날짜·시간·사용 제한 차량으로 옮겨도
    // reserved가 유지됐다(승인제·차량 제한·겹침 검사 우회). 정보 수정·취소·운행 시작/종료는 그대로 열어 둔다.
    const base = {
      organizationId: 'org-A', vehicleId: 'vehicle_A', reservedByUid: 'user_A',
      date: '2026-10-10', startTime: '09:00', endTime: '10:00', recurringGroupId: 'rcr_1',
    };
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('reservations').doc('res_reserved').set({ ...base, status: 'reserved' });
      await db.collection('reservations').doc('res_pending').set({ ...base, status: 'pending' });
      await db.collection('reservations').doc('res_cancelled').set({ ...base, status: 'cancelled' });
    });

    const ownerDb = setupContext('user_A', { role: 'employee', orgId: 'org-A' }).firestore();
    const reserved = ownerDb.collection('reservations').doc('res_reserved');

    // 감사 PoC 그대로 — 다른 차량·날짜·종일로 옮기기
    await assertFails(reserved.update({ vehicleId: 'v_restricted', date: '2026-12-24', startTime: '00:00', endTime: '23:59' }));
    // 필드 하나씩도 막힌다
    await assertFails(reserved.update({ vehicleId: 'vehicle_B' }));
    await assertFails(reserved.update({ date: '2026-12-24' }));
    await assertFails(reserved.update({ startTime: '08:00' }));
    await assertFails(reserved.update({ endTime: '18:00' }));
    await assertFails(reserved.update({ groupId: 'grp_x' }));
    await assertFails(reserved.update({ recurringGroupId: 'rcr_other' }));
    await assertFails(reserved.update({ isQuickDrive: true }));

    // 정책과 무관한 정보 수정·운행 시작은 허용
    await assertSucceeds(reserved.update({ destination: '복지관', purpose: '업무', passengerCount: 2 }));
    await assertSucceeds(reserved.update({ status: 'in_progress', actualStartTime: '09:05' }));

    // 승인되지 않은 예약을 스스로 쓸 수 있는 상태로 올리지 못한다
    const pending = ownerDb.collection('reservations').doc('res_pending');
    await assertFails(pending.update({ status: 'in_progress' }));
    await assertFails(pending.update({ status: 'in_use' }));
    await assertFails(ownerDb.collection('reservations').doc('res_cancelled').update({ status: 'reserved' }));
    // 승인 대기 예약의 취소는 허용
    await assertSucceeds(pending.update({ status: 'cancelled' }));

    // 기관 관리자는 일정·차량을 직접 바꿀 수 있다 (승인권자)
    const adminDb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    await assertSucceeds(adminDb.collection('reservations').doc('res_reserved').update({ startTime: '11:00', endTime: '12:00' }));
  });

  it('5-2. 예약 삭제 — 소유자 본인과 기관 관리자만 허용, 타 기관·타인(직원)은 차단', async () => {
    // 다일·반복 그룹 수정은 "기존 그룹 삭제 → 재생성" 경로라 삭제 권한이 필요한데
    // superAdmin 전용이던 탓에 소유자 본인조차 그룹 수정이 항상 실패했다.
    //
    // 기관 관리자를 한동안 제외했던 이유는 명의 이전이었다(createReservationSafe가
    // reservedByUid를 호출자로 강제했다). 서버가 reservedByUid를 받아 명의를 보존하도록
    // 고친 뒤 관리자 경로를 열었다 — 관리자는 이미 같은 기관 예약을 update로 고칠 수 있어,
    // 그룹 수정만 막히는 것은 경계가 아니라 반쪽짜리 제약이었다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      const base = { vehicleId: 'vehicle_A', status: 'reserved', groupId: 'grp_1', date: '2026-08-01' };
      await db.collection('reservations').doc('res_own').set({ ...base, organizationId: 'org-A', reservedByUid: 'user_A' });
      await db.collection('reservations').doc('res_admin').set({ ...base, organizationId: 'org-A', reservedByUid: 'user_A' });
      await db.collection('reservations').doc('res_other').set({ ...base, organizationId: 'org-A', reservedByUid: 'user_other' });
      await db.collection('reservations').doc('res_orgB').set({ ...base, organizationId: 'org-B', reservedByUid: 'user_B' });
    });

    const ownerDb = setupContext('user_A', { role: 'employee', orgId: 'org-A' }).firestore();
    const adminDb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const otherOrgAdminDb = setupContext('admin_B', { role: 'admin', orgId: 'org-B' }).firestore();

    // 직원이 같은 기관 타인 명의 예약을 삭제 → 차단 (관리자만 열렸다)
    await assertFails(ownerDb.collection('reservations').doc('res_other').delete());
    // 타 기관 예약 삭제 → 차단 (관리자여도)
    await assertFails(adminDb.collection('reservations').doc('res_orgB').delete());
    await assertFails(otherOrgAdminDb.collection('reservations').doc('res_other').delete());

    // 소유자 본인 예약 삭제 → 허용
    await assertSucceeds(ownerDb.collection('reservations').doc('res_own').delete());
    // 기관 관리자의 소속 기관 직원 예약 삭제 → 허용 (그룹 수정 경로)
    await assertSucceeds(adminDb.collection('reservations').doc('res_admin').delete());
  });

  it('6. 비용 데이터(주유·하이패스·정비) 교차 조직 접근 차단', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('fuelLogs').doc('fuel_B').set({
        organizationId: 'org-B', vehicleId: 'vehicle_B', driverUid: 'user_B', cost: 50000,
      });
      await db.collection('hipassCharges').doc('hp_B').set({
        organizationId: 'org-B', cardId: 'card_B', chargerUid: 'user_B', amount: 30000,
      });
      await db.collection('maintenanceRecords').doc('mt_B').set({
        organizationId: 'org-B', vehicleId: 'vehicle_B', description: '엔진오일 교체',
      });
      await db.collection('fuelLogs').doc('fuel_A').set({
        organizationId: 'org-A', vehicleId: 'vehicle_A', driverUid: 'user_A', cost: 40000,
      });
    });

    const orgAMemberDb = setupContext('user_A', { role: 'member', orgId: 'org-A' }).firestore();

    // 타 조직 비용 데이터 조회는 전부 차단
    await assertFails(orgAMemberDb.collection('fuelLogs').doc('fuel_B').get());
    await assertFails(orgAMemberDb.collection('hipassCharges').doc('hp_B').get());
    await assertFails(orgAMemberDb.collection('maintenanceRecords').doc('mt_B').get());

    // 본인 조직 데이터는 정상 조회
    await assertSucceeds(orgAMemberDb.collection('fuelLogs').doc('fuel_A').get());
  });

  it('7. 알림(notifications) 생성은 superAdmin 전용, 조회는 본인 대상만', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('notifications').doc('noti_A').set({
        targetUid: 'user_A', organizationId: 'org-A', type: 'approval', message: '승인 알림',
      });
    });

    const orgAMemberDb = setupContext('user_A', { role: 'member', orgId: 'org-A' }).firestore();

    // 일반 사용자는 같은 조직 UID 대상이라도 알림 생성 불가 (superAdmin 전용 — 알림 주입 차단)
    await assertFails(orgAMemberDb.collection('notifications').doc('noti_evil').set({
      targetUid: 'user_A2', organizationId: 'org-A', message: '피싱 텍스트 주입 시도',
    }));

    // superAdmin은 생성 가능 (승인/반려 알림 화면)
    const superDb = setupContext('super_1', { role: 'superAdmin' }).firestore();
    await assertSucceeds(superDb.collection('notifications').doc('noti_ok').set({
      targetUid: 'user_A', organizationId: 'org-A', message: '기관 승인 완료',
    }));

    // 본인 대상 알림은 조회 가능, 타인 알림은 차단
    await assertSucceeds(orgAMemberDb.collection('notifications').doc('noti_A').get());
    const orgBMemberDb = setupContext('user_B', { role: 'member', orgId: 'org-B' }).firestore();
    await assertFails(orgBMemberDb.collection('notifications').doc('noti_A').get());
  });

  // 기대 동작 표 #10 · #12 · #13
  it('8. 관리자의 organizationId 변경(교차 테넌트 권한상승) 차단', async () => {
    // given: 기관 A의 admin과 소속 직원 문서 존재
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('users').doc('admin_A').set({
        email: 'admin_a@x.com', role: 'admin', organizationId: 'org-A',
      });
      await db.collection('users').doc('user_A2').set({
        email: 'user_a2@x.com', role: 'employee', organizationId: 'org-A',
      });
    });

    const adminADb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();

    // admin이 자기 문서의 org를 타 기관으로 변경(자기 권한상승) → 차단
    await assertFails(adminADb.collection('users').doc('admin_A').update({
      organizationId: 'org-B',
    }));

    // admin이 소속 직원을 타 기관으로 이동 → 차단
    await assertFails(adminADb.collection('users').doc('user_A2').update({
      organizationId: 'org-B',
    }));

    // 정상: admin이 소속 직원 role을 변경(org 불변)하는 것은 허용
    await assertSucceeds(adminADb.collection('users').doc('user_A2').update({
      role: 'admin',
    }));
  });

  // 기대 동작 표 #12(organizationId 이전)
  it('9. admin의 organizationId 변경 차단 — 차량·운행일지·예약·주유·정비 전 컬렉션', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('vehicles').doc('v_A').set({ organizationId: 'org-A', plateNumber: '1', currentKm: 10 });
      await db.collection('driveLogs').doc('dl_A').set({ organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'user_A', startKm: 10, endKm: 20 });
      await db.collection('reservations').doc('r_A').set({ organizationId: 'org-A', vehicleId: 'v_A', reservedByUid: 'user_A', status: 'reserved' });
      await db.collection('fuelLogs').doc('f_A').set({ organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'user_A', cost: 100 });
      await db.collection('maintenanceRecords').doc('m_A').set({ organizationId: 'org-A', vehicleId: 'v_A', description: 'x' });
    });

    const adminADb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();

    // 모든 테넌트 문서에서 admin의 org 이전 시도 → 차단
    await assertFails(adminADb.collection('vehicles').doc('v_A').update({ organizationId: 'org-B' }));
    await assertFails(adminADb.collection('driveLogs').doc('dl_A').update({ organizationId: 'org-B' }));
    await assertFails(adminADb.collection('reservations').doc('r_A').update({ organizationId: 'org-B' }));
    await assertFails(adminADb.collection('fuelLogs').doc('f_A').update({ organizationId: 'org-B' }));
    await assertFails(adminADb.collection('maintenanceRecords').doc('m_A').update({ organizationId: 'org-B' }));

    // 정상: org를 유지한 채 다른 필드 수정은 허용
    await assertSucceeds(adminADb.collection('maintenanceRecords').doc('m_A').update({ description: 'y' }));
  });

  it('10. 기관(organizations) 클라이언트 직접 생성 차단 (승인 절차 우회 방지)', async () => {
    // 일반 로그인 사용자가 status:approved·inviteCode를 임의 지정해 승인된 기관을 생성 시도 → 차단
    const memberDb = setupContext('user_X', { role: 'employee' }).firestore();
    await assertFails(memberDb.collection('organizations').doc('org_evil').set({
      name: '가짜기관', applicantUid: 'user_X', status: 'approved', inviteCode: 'ABC123',
    }));

    // superAdmin은 생성 가능
    const superDb = setupContext('super_1', { role: 'superAdmin' }).firestore();
    await assertSucceeds(superDb.collection('organizations').doc('org_ok').set({
      name: '정상기관', applicantUid: 'super_1', status: 'pending',
    }));
  });

  it('10-1. 기관 동의 기록(consent) 클라이언트 변경 차단 — 위탁 계약 입증 자료 보호', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('organizations').doc('org-A').set({
        name: '기관A', applicantUid: 'admin_A', status: 'approved',
        consent: { terms: true, privacy: true, termsVersion: '2026-08-05', privacyVersion: '2026-08-05' },
      });
      // 동의 기록이 없는 레거시 기관 — 클라이언트가 뒤늦게 심는 것도 막아야 한다
      await context.firestore().collection('organizations').doc('org-legacy').set({
        name: '레거시기관', applicantUid: 'admin_L', status: 'approved',
      });
    });

    const adminADb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const superDb = setupContext('super_1', { role: 'superAdmin' }).firestore();
    const adminLDb = setupContext('admin_L', { role: 'admin', orgId: 'org-legacy' }).firestore();

    // 기관 관리자·superAdmin 모두 동의 기록 변경·삭제 차단
    await assertFails(adminADb.collection('organizations').doc('org-A').update({
      consent: { terms: true, privacy: true, termsVersion: '2099-01-01', privacyVersion: '2099-01-01' },
    }));
    await assertFails(superDb.collection('organizations').doc('org-A').update({
      consent: { terms: false, privacy: false, termsVersion: 'x', privacyVersion: 'x' },
    }));

    // 레거시 기관에 동의 기록을 클라이언트가 신설하는 것도 차단 (서버 경로만 허용)
    await assertFails(adminLDb.collection('organizations').doc('org-legacy').update({
      consent: { terms: true, privacy: true, termsVersion: '2026-08-05', privacyVersion: '2026-08-05' },
    }));

    // 정상: 동의 기록을 건드리지 않는 다른 필드 수정은 허용
    await assertSucceeds(adminADb.collection('organizations').doc('org-A').update({ hipassEnabled: false }));

    // 신청자 경로(status:'pending' + 본인 신청)도 consent를 건드리지 않으면 정상 동작해야 한다
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('organizations').doc('org-pending').set({
        name: '신청중기관', applicantUid: 'applicant_1', status: 'pending',
      });
    });
    const applicantDb = setupContext('applicant_1', { role: 'employee' }).firestore();
    await assertSucceeds(applicantDb.collection('organizations').doc('org-pending').update({ address: '서울시' }));
    // 승인되기 전에 지원 단체 자격을 미리 심어 둘 수 없다
    await assertFails(applicantDb.collection('organizations').doc('org-pending').update({ actsAsSponsorId: 'babo' }));
    await assertFails(applicantDb.collection('organizations').doc('org-pending').update({
      consent: { terms: true, privacy: true, termsVersion: '2026-08-05', privacyVersion: '2026-08-05' },
    }));

    // create 경로로 임의 동의 기록을 심는 것도 차단 (update만 막으면 우회 가능)
    await assertFails(superDb.collection('organizations').doc('org_new_evil').set({
      name: '위조기관', applicantUid: 'super_1', status: 'pending',
      consent: { terms: true, privacy: true, termsVersion: '2026-08-05', privacyVersion: '2026-08-05' },
    }));
    // consent 없는 정상 create는 계속 허용
    await assertSucceeds(superDb.collection('organizations').doc('org_new_ok').set({
      name: '정상기관', applicantUid: 'super_1', status: 'pending',
    }));
  });

  it('10-3. 기관관리자는 기관 문서의 서버 소유 필드를 쓸 수 없다 — 초대코드 가로채기·AI 재심사 반복 차단', async () => {
    // 종전 규칙은 consent만 막아 기관관리자가 inviteCode·status·증빙 경로까지 임의로 쓸 수 있었다.
    // (1) 다른 기관의 초대 코드를 자기 기관에 복사 → joinOrganization이 두 기관 중 하나를 찍어
    //     신규 직원을 가로챌 수 있었고, (2) 증빙 경로를 바꿀 때마다 autoVerifyDocument가 재발동해
    //     Gemini·알림톡 비용이 상한 없이 반복됐다. 둘 다 이 규칙 한 줄이 닫는다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('organizations').doc('org-A').set({
        name: '기관A', applicantUid: 'admin_A', applicantEmail: 'a@x.com', status: 'approved',
        inviteCode: 'AAAAAA', aiVerified: true, uniqueNumber: '123-82-00001',
        uniqueNumberImagePath: 'organizations/org-A/doc.jpg',
      });
      await context.firestore().collection('organizations').doc('org-B').set({
        name: '기관B', applicantUid: 'admin_B', status: 'approved', inviteCode: 'BBBBBB',
      });
    });

    const adminADb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const orgA = adminADb.collection('organizations').doc('org-A');

    // 초대 코드 — 타 기관 코드 복사(가로채기)·임의 값 모두 차단. 재발급은 콜러블만 한다
    await assertFails(orgA.update({ inviteCode: 'BBBBBB' }));
    await assertFails(orgA.update({ inviteCode: 'ZZZZZZ' }));
    // 승인 상태·시각
    await assertFails(orgA.update({ status: 'deleted' }));
    await assertFails(orgA.update({ approvedAt: new Date() }));
    // AI 심사 결과·증빙 경로 — 바꾸면 autoVerifyDocument가 재발동한다
    await assertFails(orgA.update({ aiVerified: false }));
    await assertFails(orgA.update({ aiVerifyDetail: { rejected: false } }));
    await assertFails(orgA.update({ uniqueNumberImagePath: 'organizations/org-A/other.jpg' }));
    // 신청 시 확정된 신원·수신처
    await assertFails(orgA.update({ uniqueNumber: '999-82-99999' }));
    await assertFails(orgA.update({ applicantEmail: 'attacker@evil.com' }));
    await assertFails(orgA.update({ applicantPhone: '010-0000-0000' }));
    // 지원 단체 지정 — 다른 기관의 이름·지원 차량을 보는 자격이라 스스로 줄 수 없다
    await assertFails(orgA.update({ actsAsSponsorId: 'babo' }));
    // 허용 필드와 섞어도 차단 (한 필드라도 걸리면 전체 거부)
    await assertFails(orgA.update({ hipassEnabled: false, inviteCode: 'BBBBBB' }));

    // 정상: 설정 화면이 저장하는 필드는 계속 허용
    await assertSucceeds(orgA.update({ name: '기관A 수정', phone: '02-000-0000', hipassEnabled: false }));
    await assertSucceeds(orgA.update({ approvalLine: [{ title: '팀장' }], sites: [] }));
    await assertSucceeds(orgA.update({ vehicleSponsors: [{ id: 'babo', vehicleIds: ['v1'] }] }));

    // superAdmin은 승인·반려·복구 경로가 있으므로 종전대로 쓸 수 있다
    const superDb = setupContext('super_1', { role: 'superAdmin' }).firestore();
    await assertSucceeds(superDb.collection('organizations').doc('org-A').update({ inviteCode: 'CCCCCC' }));
    await assertSucceeds(superDb.collection('organizations').doc('org-A').update({ actsAsSponsorId: 'babo' }));
    await assertSucceeds(superDb.collection('organizations').doc('org-A').update({ status: 'rejected', rejectedAt: new Date() }));
  });

  it('10-2. 직원 이용약관 동의 기록(users.consent) 클라이언트 변경·주입 차단', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('users').doc('user_A').set({
        email: 'a@example.com', name: '직원A', role: 'employee', organizationId: 'org-A',
        consent: { terms: true, termsVersion: '2026-08-05' },
      });
      // 동의 기록이 없는 레거시 직원
      await db.collection('users').doc('user_L').set({
        email: 'l@example.com', name: '직원L', role: 'employee', organizationId: 'org-A',
      });
    });

    const ownerDb = setupContext('user_A', { role: 'employee', orgId: 'org-A' }).firestore();
    const adminDb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const superDb = setupContext('super_1', { role: 'superAdmin' }).firestore();
    const legacyOwnerDb = setupContext('user_L', { role: 'employee', orgId: 'org-A' }).firestore();

    // 본인·기관관리자·superAdmin 모두 동의 기록 변경 차단
    await assertFails(ownerDb.collection('users').doc('user_A').update({
      consent: { terms: true, termsVersion: '2099-01-01' },
    }));
    await assertFails(adminDb.collection('users').doc('user_A').update({
      consent: { terms: false, termsVersion: 'x' },
    }));
    await assertFails(superDb.collection('users').doc('user_A').update({
      consent: { terms: false, termsVersion: 'x' },
    }));

    // 동의하지 않은 레거시 직원이 스스로 동의 기록을 심는 것도 차단
    await assertFails(legacyOwnerDb.collection('users').doc('user_L').update({
      consent: { terms: true, termsVersion: '2026-08-05' },
    }));

    // 정상: 동의 기록을 건드리지 않는 본인 프로필 수정은 허용
    await assertSucceeds(ownerDb.collection('users').doc('user_A').update({ phone: '010-1111-2222' }));

    // 신규 가입 시 클라이언트 create로 동의 기록을 심는 것도 차단
    const newUserDb = setupContext('user_new', { firebase: { sign_in_provider: 'google.com' } }).firestore();
    await assertFails(newUserDb.collection('users').doc('user_new').set({
      email: 'new@example.com', consent: { terms: true, termsVersion: '2026-08-05' },
    }));
    await assertSucceeds(newUserDb.collection('users').doc('user_new').set({ email: 'new@example.com' }));
  });

  it('10-3. 접속기록(auditLogs) — 클라이언트 쓰기 전면 차단, 읽기는 점검 주체만', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('auditLogs').doc('log_A').set({
        organizationId: 'org-A', action: 'update', targetType: 'driveLog',
        targetId: 'dl_A', actorUid: null, actorSource: 'unknown', subjectUids: ['user_A'],
      });
    });

    const adminADb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const employeeADb = setupContext('user_A', { role: 'employee', orgId: 'org-A' }).firestore();
    const adminBDb = setupContext('admin_B', { role: 'admin', orgId: 'org-B' }).firestore();
    const superDb = setupContext('super_1', { role: 'superAdmin' }).firestore();

    // 쓰기: 누구도 불가 (Admin SDK 트리거 전용)
    await assertFails(adminADb.collection('auditLogs').doc('log_new').set({
      organizationId: 'org-A', action: 'create', targetType: 'driveLog', targetId: 'x',
    }));
    await assertFails(superDb.collection('auditLogs').doc('log_new2').set({
      organizationId: 'org-A', action: 'create', targetType: 'driveLog', targetId: 'x',
    }));
    // 기록 인멸 차단 — 수정·삭제 모두 불가
    await assertFails(adminADb.collection('auditLogs').doc('log_A').update({ action: 'create' }));
    await assertFails(superDb.collection('auditLogs').doc('log_A').update({ action: 'create' }));
    await assertFails(adminADb.collection('auditLogs').doc('log_A').delete());
    await assertFails(superDb.collection('auditLogs').doc('log_A').delete());

    // 읽기: 해당 기관 관리자와 superAdmin만
    await assertSucceeds(adminADb.collection('auditLogs').doc('log_A').get());
    await assertSucceeds(superDb.collection('auditLogs').doc('log_A').get());
    // 일반 직원은 자기 기관 기록도 볼 수 없다 (점검 주체가 아니다)
    await assertFails(employeeADb.collection('auditLogs').doc('log_A').get());
    // 타 기관 관리자는 차단 (멀티테넌트 격리)
    await assertFails(adminBDb.collection('auditLogs').doc('log_A').get());

    // 기관 미소속 계정(superAdmin)의 기록은 __system__으로 남는다 — superAdmin만 읽는다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('auditLogs').doc('log_sys').set({
        organizationId: '__system__', action: 'update', targetType: 'user',
        targetId: 'super_1', actorUid: null, actorSource: 'unknown', subjectUids: ['super_1'],
        changedFields: ['role'],
      });
    });
    await assertSucceeds(superDb.collection('auditLogs').doc('log_sys').get());
    await assertFails(adminADb.collection('auditLogs').doc('log_sys').get());
    await assertFails(adminBDb.collection('auditLogs').doc('log_sys').get());
  });


  it('10-3b. 접속기록 목록 조회 — 기관 필터가 있어야 통과한다 (점검 화면의 전제)', async () => {
    // 문서 단건 get이 통과하는 것과 목록 조회(list)가 통과하는 것은 별개다.
    // 점검 화면(getAuditLogs)은 list로 읽으므로, 기관 필터가 빠진 쿼리가 통째로
    // 거부되는 것을 여기서 고정한다 — 필터를 지우면 화면이 조용히 비는 대신 이 테스트가 깨진다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('auditLogs').doc('log_A1').set({
        organizationId: 'org-A', action: 'login', targetType: 'session',
        targetId: 'user_A', actorUid: 'user_A', actorSource: 'auth', subjectUids: ['user_A'],
        at: new Date('2026-08-01T09:00:00Z'),
      });
      await db.collection('auditLogs').doc('log_B1').set({
        organizationId: 'org-B', action: 'login', targetType: 'session',
        targetId: 'user_B', actorUid: 'user_B', actorSource: 'auth', subjectUids: ['user_B'],
        at: new Date('2026-08-01T09:00:00Z'),
      });
    });

    const adminADb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const employeeADb = setupContext('user_A', { role: 'employee', orgId: 'org-A' }).firestore();

    // 자기 기관 필터 + 최신순 — 화면이 실제로 쓰는 쿼리 형태
    await assertSucceeds(
      adminADb.collection('auditLogs').where('organizationId', '==', 'org-A').orderBy('at', 'desc').limit(50).get()
    );
    // 유형 필터(action in) 조합도 같은 경계로 통과한다
    await assertSucceeds(
      adminADb.collection('auditLogs')
        .where('organizationId', '==', 'org-A')
        .where('action', 'in', ['create', 'update', 'delete'])
        .orderBy('at', 'desc').limit(50).get()
    );
    // 기관 필터가 없으면 타 기관 문서가 섞이므로 쿼리 전체가 거부된다
    await assertFails(adminADb.collection('auditLogs').orderBy('at', 'desc').limit(50).get());
    // 타 기관을 지목한 조회도 거부
    await assertFails(adminADb.collection('auditLogs').where('organizationId', '==', 'org-B').get());
    // 직원은 점검 주체가 아니라 자기 기관 목록도 못 읽는다
    await assertFails(employeeADb.collection('auditLogs').where('organizationId', '==', 'org-A').get());
  });


  it('10-4. 행위자 스탬프(lastEditedByUid) — 타인 명의 위조 차단, 생략은 허용', async () => {
    // 접속기록의 '계정' 항목(고시 제16조). 클라이언트가 심되 Rules가 인증 토큰과의
    // 일치를 강제하므로 타인 명의로는 심을 수 없다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('vehicles').doc('v_A').set({ organizationId: 'org-A', plateNumber: '1', currentKm: 10 });
      await db.collection('driveLogs').doc('log_A').set({
        organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'user_A', createdByUid: 'user_A', startKm: 0, endKm: 10,
      });
      await db.collection('users').doc('user_A').set({ organizationId: 'org-A', name: '직원A', email: 'a@t.kr', role: 'employee' });
      await db.collection('users').doc('user_T').set({ organizationId: 'org-A', name: '직원T', email: 't@t.kr', role: 'employee' });
    });

    const memberA = setupContext('user_A', { role: 'member', orgId: 'org-A' }).firestore();
    const adminA = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();

    // (1) 본인 uid로 스탬프 → 허용
    await assertSucceeds(memberA.collection('driveLogs').doc('log_A').update({
      destination: '용산구청', lastEditedByUid: 'user_A',
    }));

    // (2) 타인 uid로 스탬프 위조 → 차단. 이 한 줄이 스탬프를 신뢰할 수 있게 만든다.
    await assertFails(memberA.collection('driveLogs').doc('log_A').update({
      destination: '남산', lastEditedByUid: 'user_X',
    }));

    // (3) 스탬프 생략 → 허용. 모든 update에 요구하면 스탬프를 심지 않는 경로가
    //     통째로 permission-denied가 된다(Phase 129의 함정). 누락은 감사 로그에
    //     actorSource:'unknown'으로 드러나므로 조용히 묻히지 않는다.
    await assertSucceeds(memberA.collection('driveLogs').doc('log_A').update({ destination: '이태원' }));

    // (4) users 문서도 같은 규칙 — 관리자가 타인 권한을 바꿀 때 본인 명의로만 스탬프 가능
    await assertSucceeds(adminA.collection('users').doc('user_T').update({
      role: 'admin', lastEditedByUid: 'admin_A',
    }));

    // (5) 관리자가 피해자 명의로 스탬프를 심어 책임을 떠넘기는 시도 → 차단
    await assertFails(adminA.collection('users').doc('user_T').update({
      role: 'employee', lastEditedByUid: 'user_T',
    }));
  });


  it('10-4b. 예약 스탬프(lastEditedByUid + lastEditId) — 이번 쓰기 ID만 바꿔 남에게 떠넘기기 차단', async () => {
    // 감사 트리거는 lastEditId가 바뀐 쓰기에서만 스탬프를 행위자로 인정한다(서버 쓰기의 무고한 귀속 방지).
    // 그래서 lastEditId만 새로 찍고 uid는 지난 수정자 것을 두는 쓰기를 막아야 한다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('reservations').doc('res_stamp').set({
        organizationId: 'org-A', vehicleId: 'v_A', reservedByUid: 'user_A', status: 'reserved',
        date: '2026-10-10', startTime: '09:00', endTime: '10:00',
        lastEditedByUid: 'user_T', lastEditId: 'old',
      });
    });
    const ownerA = setupContext('user_A', { role: 'member', orgId: 'org-A' }).firestore();
    const adminA = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const owned = ownerA.collection('reservations').doc('res_stamp');
    const asAdmin = adminA.collection('reservations').doc('res_stamp');

    // (1) 저장된 스탬프가 남(user_T)의 것일 때 새 ID만 찍기 → 차단 (지난 수정자에게 떠넘기기)
    await assertFails(owned.update({ destination: '시청', lastEditId: 'e2' }));
    // (2) 본인 uid + 새 ID → 허용
    await assertSucceeds(owned.update({ destination: '구청', lastEditedByUid: 'user_A', lastEditId: 'e1' }));
    // (3) 남의 uid로 위조 → 차단
    await assertFails(owned.update({ destination: '남산', lastEditedByUid: 'user_T', lastEditId: 'e3' }));
    // (4) 관리자도 본인 명의만
    await assertSucceeds(asAdmin.update({ status: 'cancelled', lastEditedByUid: 'admin_A', lastEditId: 'e4' }));
    await assertFails(asAdmin.update({ status: 'reserved', lastEditedByUid: 'user_A', lastEditId: 'e5' }));
    // (5) 스탬프를 건드리지 않는 쓰기 → 허용 (트리거는 행위자를 unknown으로 남긴다)
    await assertSucceeds(asAdmin.update({ reservedByName: '직원A' }));
  });


  it('10-5. 전체 공지 이력(broadcasts) — 클라이언트 쓰기 전면 차단, 읽기는 운영자만', async () => {
    // sendBroadcastNotice(Admin SDK)만 기록한다. 발송자 uid가 담기므로 읽기도 운영자 한정.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('broadcasts').doc('bc_1').set({
        title: '약관 개정 안내', message: '8월 10일 시행', actorUid: 'sa_1',
        recipientCount: 812, status: 'sent',
      });
    });

    const superAdmin = setupContext('sa_1', { role: 'superAdmin' }).firestore();
    const adminA = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const memberA = setupContext('user_A', { role: 'member', orgId: 'org-A' }).firestore();

    // (1) 운영자만 읽는다
    await assertSucceeds(superAdmin.collection('broadcasts').doc('bc_1').get());
    await assertFails(adminA.collection('broadcasts').doc('bc_1').get());
    await assertFails(memberA.collection('broadcasts').doc('bc_1').get());

    // (2) 운영자조차 쓸 수 없다 — 발송하지 않은 이력을 만들거나 지울 수 없어야 한다
    await assertFails(superAdmin.collection('broadcasts').doc('bc_2').set({ title: '위조' }));
    await assertFails(superAdmin.collection('broadcasts').doc('bc_1').update({ recipientCount: 0 }));
    await assertFails(superAdmin.collection('broadcasts').doc('bc_1').delete());
  });

  it('11. 비밀 사용자 데이터(users/{uid}/private) — 본인·같은 기관 모두 접근 차단 (Functions 전용)', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().doc('users/user_A/private/oauth').set({
        accessToken: 'a', refreshToken: 'r', expiryDate: 1,
      });
    });

    // 본인조차 클라이언트에서 토큰을 읽거나 쓸 수 없다 (Admin SDK 전용)
    const ownerDb = setupContext('user_A', { role: 'employee', orgId: 'org-A' }).firestore();
    await assertFails(ownerDb.doc('users/user_A/private/oauth').get());
    await assertFails(ownerDb.doc('users/user_A/private/oauth').set({ accessToken: 'z' }));

    // 같은 기관 타 멤버도 당연히 차단
    const mateDb = setupContext('user_A2', { role: 'employee', orgId: 'org-A' }).firestore();
    await assertFails(mateDb.doc('users/user_A/private/oauth').get());
  });

  it('11-1. 기관 미소속(orgId null) 사용자 간 PII 상호 열람 차단 — "null == null" 우회 방지', async () => {
    // 탈퇴·기관 이동 대기 계정은 organizationId가 null로 명시 저장되고
    // 클레임의 orgId도 null이 된다(setCustomClaims). "같은 기관 멤버" 조건이
    // null == null로 성립해 미소속 계정끼리 이메일·이름·연락처를 읽을 수 있었다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('users').doc('orphan_A').set({
        organizationId: null, name: '미소속A', email: 'a@t.kr', role: 'employee',
      });
      await db.collection('users').doc('orphan_B').set({
        organizationId: null, name: '미소속B', email: 'b@t.kr', role: 'employee',
      });
      await db.collection('users').doc('user_C').set({
        organizationId: 'org-C', name: '직원C', email: 'c@t.kr', role: 'employee',
      });
    });

    const orphanADb = setupContext('orphan_A', { role: 'employee', orgId: null }).firestore();

    // (1) 미소속끼리 상호 열람 차단
    await assertFails(orphanADb.collection('users').doc('orphan_B').get());

    // (2) 미소속 → 기관 소속 사용자 열람도 차단
    await assertFails(orphanADb.collection('users').doc('user_C').get());

    // (3) 본인 문서는 계속 읽을 수 있다 (회귀 가드 — 재가입 화면의 전제)
    await assertSucceeds(orphanADb.collection('users').doc('orphan_A').get());

    // (4) 기관 소속 멤버 간 열람은 계속 허용된다 (회귀 가드 — 정당한 접근 경로 보존)
    const memberCDb = setupContext('user_C2', { role: 'employee', orgId: 'org-C' }).firestore();
    await assertSucceeds(memberCDb.collection('users').doc('user_C').get());
  });

  it('12. 직원의 정비 기록 작성 — 본인 것만 허용, 차량 차단(blockVehicle)은 금지', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      // 관리자가 만든 기록 (작성자 없음)
      await db.collection('maintenanceRecords').doc('m_admin').set({
        organizationId: 'org-A', vehicleId: 'v_A', type: 'oil', blockVehicle: false,
      });
      // 다른 직원이 만든 기록
      await db.collection('maintenanceRecords').doc('m_other').set({
        organizationId: 'org-A', vehicleId: 'v_A', type: 'repair', blockVehicle: false, createdByUid: 'emp_2',
      });
      // 본인이 만든 기록
      await db.collection('maintenanceRecords').doc('m_mine').set({
        organizationId: 'org-A', vehicleId: 'v_A', type: 'repair', blockVehicle: false, createdByUid: 'emp_1',
      });
    });

    const empDb = setupContext('emp_1', { role: 'employee', orgId: 'org-A' }).firestore();

    // 본인 작성 정비 기록 생성 (blockVehicle:false) → 허용
    await assertSucceeds(empDb.collection('maintenanceRecords').doc('m_new').set({
      organizationId: 'org-A', vehicleId: 'v_A', type: 'repair', description: '범퍼 수리',
      createdByUid: 'emp_1', blockVehicle: false,
    }));

    // 차량 차단을 켜서 생성 시도 → 차단 (예약 취소 권한 우회 방지)
    await assertFails(empDb.collection('maintenanceRecords').doc('m_block').set({
      organizationId: 'org-A', vehicleId: 'v_A', type: 'repair',
      createdByUid: 'emp_1', blockVehicle: true,
    }));

    // 작성자를 타인으로 위조해 생성 시도 → 차단
    await assertFails(empDb.collection('maintenanceRecords').doc('m_forge').set({
      organizationId: 'org-A', vehicleId: 'v_A', type: 'repair',
      createdByUid: 'emp_2', blockVehicle: false,
    }));

    // 본인 기록 수정 → 허용
    await assertSucceeds(empDb.collection('maintenanceRecords').doc('m_mine').update({ description: '수정' }));

    // 본인 기록이라도 차량 차단으로 전환하는 수정 → 차단
    await assertFails(empDb.collection('maintenanceRecords').doc('m_mine').update({ blockVehicle: true }));

    // 타인·관리자 작성 기록 수정·삭제 → 차단
    await assertFails(empDb.collection('maintenanceRecords').doc('m_other').update({ description: '침범' }));
    await assertFails(empDb.collection('maintenanceRecords').doc('m_other').delete());
    await assertFails(empDb.collection('maintenanceRecords').doc('m_admin').update({ description: '침범' }));
    await assertFails(empDb.collection('maintenanceRecords').doc('m_admin').delete());

    // 본인 기록 삭제 → 허용 (마지막에 수행)
    await assertSucceeds(empDb.collection('maintenanceRecords').doc('m_mine').delete());
  });

  it('12-1. 금액·거리 필드의 음수 저장 차단 — 주유·충전·정비 기록', async () => {
    // 화면(각 훅의 validateNonNegativeFields)이 먼저 막지만, 클라이언트를 우회한
    // '불가능한 값'을 서버에서도 끊는다. driveLogs의 startKm >= 0과 같은 목적.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('hipassCards').doc('c_A').set({ organizationId: 'org-A', cardNumber: '1', balance: 10000 });
      // 이미 음수가 박힌 옛 기록 — 다른 필드 수정 길이 막히지 않아야 한다
      await db.collection('maintenanceRecords').doc('m_legacy').set({
        organizationId: 'org-A', vehicleId: 'v_A', type: 'oil', blockVehicle: false,
        createdByUid: 'emp_1', cost: -50000,
      });
    });

    const empDb = setupContext('emp_1', { role: 'employee', orgId: 'org-A' }).firestore();

    // ── 주유 기록 ──
    await assertSucceeds(empDb.collection('fuelLogs').doc('f_ok').set({
      organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'emp_1',
      meterReading: 51000, fuelAmount: 40, fuelCost: 60000,
    }));
    await assertFails(empDb.collection('fuelLogs').doc('f_cost').set({
      organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'emp_1',
      meterReading: 51000, fuelAmount: 40, fuelCost: -60000,
    }));
    await assertFails(empDb.collection('fuelLogs').doc('f_amount').set({
      organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'emp_1',
      meterReading: 51000, fuelAmount: -40, fuelCost: 60000,
    }));
    await assertFails(empDb.collection('fuelLogs').doc('f_meter').set({
      organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'emp_1',
      meterReading: -51000, fuelAmount: 40, fuelCost: 60000,
    }));
    // 수정으로 음수를 밀어 넣는 것도 차단
    await assertFails(empDb.collection('fuelLogs').doc('f_ok').update({ fuelCost: -1 }));

    // ── 하이패스 충전 기록 ──
    await assertSucceeds(empDb.collection('hipassCharges').doc('h_ok').set({
      organizationId: 'org-A', cardId: 'c_A', chargerUid: 'emp_1', chargeAmount: 50000,
    }));
    await assertFails(empDb.collection('hipassCharges').doc('h_neg').set({
      organizationId: 'org-A', cardId: 'c_A', chargerUid: 'emp_1', chargeAmount: -50000,
    }));
    // 상한 — 잔액은 서버가 충전금액만큼 더하므로, 상한이 없으면 기록 한 건으로 잔액을 임의로
    // 키울 수 있었다(2026-10-03 감사 부록). 운행일지 사용액 상한(hipassUsageValid)과 같은 선이다.
    await assertSucceeds(empDb.collection('hipassCharges').doc('h_cap').set({
      organizationId: 'org-A', cardId: 'c_A', chargerUid: 'emp_1', chargeAmount: 1000000,
    }));
    await assertFails(empDb.collection('hipassCharges').doc('h_over').set({
      organizationId: 'org-A', cardId: 'c_A', chargerUid: 'emp_1', chargeAmount: 999999999,
    }));
    // 수정으로 상한을 넘기는 것도 차단 (본인 기록)
    await assertFails(empDb.collection('hipassCharges').doc('h_ok').update({
      chargeAmount: 1000001, lastEditedByUid: 'emp_1',
    }));
    // 금액을 건드리지 않는 수정은 상한 검사를 타지 않는다
    await assertSucceeds(empDb.collection('hipassCharges').doc('h_ok').update({
      memo: '영수증 확인', lastEditedByUid: 'emp_1',
    }));

    // ── 정비 기록 ──
    await assertSucceeds(empDb.collection('maintenanceRecords').doc('m_ok').set({
      organizationId: 'org-A', vehicleId: 'v_A', createdByUid: 'emp_1', blockVehicle: false,
      cost: 50000, km: 45000, nextDueKm: 50000,
    }));
    // 미입력(null)은 선택 항목이므로 통과해야 한다
    await assertSucceeds(empDb.collection('maintenanceRecords').doc('m_null').set({
      organizationId: 'org-A', vehicleId: 'v_A', createdByUid: 'emp_1', blockVehicle: false,
      cost: null, km: null, nextDueKm: null,
    }));
    await assertFails(empDb.collection('maintenanceRecords').doc('m_cost').set({
      organizationId: 'org-A', vehicleId: 'v_A', createdByUid: 'emp_1', blockVehicle: false,
      cost: -50000,
    }));
    await assertFails(empDb.collection('maintenanceRecords').doc('m_km').set({
      organizationId: 'org-A', vehicleId: 'v_A', createdByUid: 'emp_1', blockVehicle: false,
      km: -100,
    }));

    // 이미 음수가 박힌 옛 기록의 **다른 필드** 수정은 여전히 허용 (Phase 129·132의 함정 회피)
    await assertSucceeds(empDb.collection('maintenanceRecords').doc('m_legacy').update({ description: '설명만 수정' }));
    // 같은 기록이라도 음수를 새로 밀어 넣는 수정은 차단
    await assertFails(empDb.collection('maintenanceRecords').doc('m_legacy').update({ km: -1 }));
  });

  // 기대 동작 표 #3 · #6b · #7(수정) · #11(수정)
  it('9. 운행일지 대표 운전자 지정/수정 권한 (작성자·관리자, 구 데이터 폴백)', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('vehicles').doc('v_A').set({ organizationId: 'org-A', plateNumber: '1', currentKm: 10 });
      // 구 데이터: createdByUid 없음, driverUid=본인
      await db.collection('driveLogs').doc('legacy_mine').set({
        organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'user_A', startKm: 0, endKm: 10,
      });
      // 구 데이터: createdByUid 없음, driverUid=타인
      await db.collection('driveLogs').doc('legacy_other').set({
        organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'user_X', startKm: 0, endKm: 10,
      });
      // 신 데이터: user_A가 작성, 대표 운전자는 타인(user_X)
      await db.collection('driveLogs').doc('owned_by_A').set({
        organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'user_X', createdByUid: 'user_A', startKm: 0, endKm: 10,
      });
    });

    const memberA = setupContext('user_A', { role: 'member', orgId: 'org-A' }).firestore();
    const memberC = setupContext('user_C', { role: 'member', orgId: 'org-A' }).firestore();
    const adminA = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();

    // (1) 작성자가 타인을 대표 운전자로 지정해 생성 → 허용 (createdByUid=본인)
    await assertSucceeds(memberA.collection('driveLogs').doc('new_A').set({
      organizationId: 'org-A', vehicleId: 'v_A',
      driverUid: 'user_X', createdByUid: 'user_A', startKm: 10, endKm: 20,
    }));

    // (2) 작성자 본인 소유 일지의 대표 운전자 변경 → 허용
    await assertSucceeds(memberA.collection('driveLogs').doc('owned_by_A').update({ driverUid: 'user_Y' }));

    // (3) 비소유자·비관리자의 대표 운전자 변경 시도 → 차단
    await assertFails(memberC.collection('driveLogs').doc('owned_by_A').update({ driverUid: 'user_C' }));

    // (4) 구 데이터(createdByUid 없음)에서 driverUid==본인이면 폴백으로 수정 허용
    await assertSucceeds(memberA.collection('driveLogs').doc('legacy_mine').update({ driverUid: 'user_Y' }));

    // (5) 구 데이터에서 driverUid가 타인이면 비관리자는 수정 불가
    await assertFails(memberC.collection('driveLogs').doc('legacy_other').update({ driverUid: 'user_C' }));

    // (6) 관리자는 타인 소유 일지의 대표 운전자 변경 가능
    await assertSucceeds(adminA.collection('driveLogs').doc('owned_by_A').update({ driverUid: 'user_Z' }));

    // (7) createdByUid는 불변 (소유자도 변경 불가)
    await assertFails(memberA.collection('driveLogs').doc('owned_by_A').update({ createdByUid: 'user_C' }));

    // (8) 슈퍼관리자는 소속 기관이 없어도 어느 기관에든 운행일지 생성 가능 (지원·테스트용)
    const superAdmin = setupContext('sa_1', { role: 'superAdmin' }).firestore();
    await assertSucceeds(superAdmin.collection('driveLogs').doc('sa_log').set({
      organizationId: 'org-A', vehicleId: 'v_A',
      driverUid: 'user_X', createdByUid: 'sa_1', startKm: 20, endKm: 30,
    }));

    // (9) 슈퍼관리자도 작성자(createdByUid) 위조는 불가
    await assertFails(superAdmin.collection('driveLogs').doc('sa_forge').set({
      organizationId: 'org-A', vehicleId: 'v_A',
      driverUid: 'user_X', createdByUid: 'someone_else', startKm: 20, endKm: 30,
    }));
  });

  // 기대 동작 표 #21
  it('13. 메신저 어시스턴트 서버 전용 컬렉션 — 클라이언트 접근 전면 차단', async () => {
    // 연동 매핑·매핑 캐시·task 큐·확인 문서는 Functions(Admin SDK) 전용이며
    // 어떤 역할의 클라이언트도 읽거나 쓸 수 없어야 한다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('integrations').doc('slack_T123').set({ organizationId: 'org-A', enabled: true });
      await db.collection('slackUsers').doc('T123_U1').set({ uid: 'user_A', email: 'a@x.com' });
      await db.collection('slackTasks').doc('Ev1').set({ kind: 'message', teamId: 'T123' });
      await db.collection('slackConfirmations').doc('conf1').set({ slackUserId: 'U1', status: 'pending' });
      await db.collection('tmapCache').doc('hash1').set({ value: { lat: 37.5, lon: 127 }, expiresAt: new Date() });
      await db.collection('tmapUsage').doc('2026-12-02').set({ route: 1, bySource: { route_app: 1 }, expiresAt: new Date() });
      // 같은 "전면 차단" 형제 4종 — 규칙 파일에는 있었지만 테스트에 없어 하나가 열려도 알 수 없었다
      await db.collection('assistantConversations').doc('conv1').set({ organizationId: 'org-A', turns: [] });
      await db.collection('assistantVehicleCache').doc('org-A').set({ vehicles: [] });
      await db.collection('slackOauthStates').doc('nonce1').set({ organizationId: 'org-A', expiresAt: new Date() });
      await db.collection('calendarBindings').doc('cal1').set({ organizationId: 'org-A', vehicleId: 'v_A' });
      await db.collection('hipassBalanceEvents').doc('evt1_delta').set({ organizationId: 'org-A', cardId: 'c1', delta: 5000, expiresAt: new Date() });
      await db.collection('externalApiKeys').doc('keyhash1').set({ organizationId: 'org-A', hint: 'AbCd' });
      await db.collection('feedbackReplyRequests').doc('f1').set({ replyText: '답변', status: 'sent' });
    });

    // 슈퍼관리자조차 접근 불가 (전면 false)
    const superDb = setupContext('super_1', { role: 'superAdmin' }).firestore();
    await assertFails(superDb.collection('integrations').doc('slack_T123').get());
    await assertFails(superDb.collection('slackTasks').doc('Ev1').get());

    // 일반 사용자의 읽기·쓰기 모두 차단
    const memberDb = setupContext('user_A', { role: 'employee', orgId: 'org-A' }).firestore();
    await assertFails(memberDb.collection('integrations').doc('slack_T123').get());
    await assertFails(memberDb.collection('slackUsers').doc('T123_U1').get());
    await assertFails(memberDb.collection('slackConfirmations').doc('conf1').get());
    // TMAP 캐시 — 기관 주소·목적지 좌표가 담기므로 클라이언트가 훑어볼 수 있으면 안 된다
    await assertFails(memberDb.collection('tmapCache').doc('hash1').get());
    await assertFails(memberDb.collection('tmapCache').doc('hash2').set({ value: null, expiresAt: new Date() }));
    // TMAP 하루 호출 수 — 서버만 세고 헬스 체크(서버)만 읽는다. 클라이언트가 고치면 한도 알림을 속일 수 있다
    await assertFails(memberDb.collection('tmapUsage').doc('2026-12-02').get());
    await assertFails(memberDb.collection('tmapUsage').doc('2026-12-02').set({ route: 0 }));

    // 특히 예약 확인 문서를 임의 생성해 예약을 밀어넣는 우회 시도 → 차단
    await assertFails(memberDb.collection('slackConfirmations').doc('conf_evil').set({
      slackUserId: 'U1', status: 'pending', proposal: { organizationId: 'org-A', vehicleId: 'v_A' },
    }));
    // integrations 위조로 타 워크스페이스를 자기 기관에 연결하는 시도 → 차단
    await assertFails(memberDb.collection('integrations').doc('slack_EVIL').set({
      organizationId: 'org-A', enabled: true,
    }));

    // 어시스턴트 대화 이력·차량 캐시·OAuth state·캘린더 바인딩 — 읽기·쓰기 모두 차단
    // (기관관리자·superAdmin 포함. 캘린더 바인딩은 기관 경계를 넘은 사고가 있었다 — Phase 168)
    const adminDb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    for (const [col, id] of [
      ['assistantConversations', 'conv1'],
      ['assistantVehicleCache', 'org-A'],
      ['slackOauthStates', 'nonce1'],
      ['calendarBindings', 'cal1'],
      // 하이패스 잔액 처리 표시 — 지우면 같은 반영을 되풀이시키고, 미리 만들면 반영을 막는다
      ['hipassBalanceEvents', 'evt1_delta'],
      // 외부 연동 API 키(문서 ID = 키 해시) — 읽으면 어느 기관이 키를 쓰는지 드러나고,
      // 쓸 수 있으면 자기가 고른 키를 다른 기관에 심을 수 있다. 관리는 manageExternalApiKey 콜러블만
      ['externalApiKeys', 'keyhash1'],
      ['feedbackReplyRequests', 'f1'],
    ] as const) {
      await assertFails(memberDb.collection(col).doc(id).get());
      await assertFails(adminDb.collection(col).doc(id).get());
      await assertFails(superDb.collection(col).doc(id).get());
      await assertFails(adminDb.collection(col).doc(`${id}_evil`).set({ organizationId: 'org-A' }));
    }
  });

  it('21. 도착 km < 출발 km — 불가능한 값을 서버에서 끊는다 (정상 경로는 열어 둔다)', async () => {
    // 화면(validateDriveLogForm)이 이미 막지만 클라이언트를 우회하면 통과했다.
    // 목적은 위조 차단이 아니라 정합성이다 — 내보내기가 음수 주행거리를 방어할 필요가 없어진다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('vehicles').doc('v_A').set({ organizationId: 'org-A', plateNumber: '1', currentKm: 143 });
      await db.collection('users').doc('user_A').set({ organizationId: 'org-A', name: '직원A', email: 'a@t.kr', role: 'employee' });
      // 정상 기록
      await db.collection('driveLogs').doc('log_ok').set({
        organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'user_A', createdByUid: 'user_A', startKm: 100, endKm: 143,
      });
      // 규칙 도입 전에 들어간 '이미 어긋난' 기록 — 이걸 손볼 길이 막히면 안 된다
      await db.collection('driveLogs').doc('log_broken').set({
        organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'user_A', createdByUid: 'user_A', startKm: 143, endKm: 140,
      });
    });

    const memberA = setupContext('user_A', { role: 'member', orgId: 'org-A' }).firestore();
    const base = { organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'user_A', createdByUid: 'user_A' };

    // (1) 생성: 도착 < 출발 → 차단
    await assertFails(memberA.collection('driveLogs').doc('new_bad').set({ ...base, startKm: 143, endKm: 140 }));

    // (2) 생성: 도착 >= 출발 → 허용 (같은 값도 허용 — 제자리 운행)
    await assertSucceeds(memberA.collection('driveLogs').doc('new_ok').set({ ...base, startKm: 143, endKm: 143 }));

    // (3) 생성: 도착 km가 아직 없는 기록 → 허용. 두 필드가 다 있을 때만 비교한다.
    await assertSucceeds(memberA.collection('driveLogs').doc('new_partial').set({ ...base, startKm: 143 }));

    // (4) 수정: 도착을 출발보다 작게 → 차단
    await assertFails(memberA.collection('driveLogs').doc('log_ok').update({ endKm: 50 }));

    // (5) 수정: 출발을 도착보다 크게 → 차단 (반대 방향도 막힌다)
    await assertFails(memberA.collection('driveLogs').doc('log_ok').update({ startKm: 200 }));

    // (6) 수정: 정상 범위 → 허용
    await assertSucceeds(memberA.collection('driveLogs').doc('log_ok').update({ endKm: 150 }));

    // (7) **이미 어긋난 기록의 다른 필드 수정 → 허용.** 이걸 막으면 그 기록을 아예
    //     손볼 수 없게 된다(Phase 129·132의 함정). km를 건드릴 때만 순서를 검사한다.
    await assertSucceeds(memberA.collection('driveLogs').doc('log_broken').update({ destination: '서울역' }));

    // (8) 어긋난 기록을 바로잡는 수정 → 허용
    await assertSucceeds(memberA.collection('driveLogs').doc('log_broken').update({ endKm: 145 }));
  });

  /**
   * 의견(feedbacks) 생성이 **서버 비용을 부르는 쓰기**라는 점을 규칙으로 못박는다.
   *
   * 이 컬렉션의 onCreate(notifyNewFeedback)는 Discord 웹훅을 실행한다(당시에는 첨부 다운로드·
   * Gemini 호출까지 — AI 초안은 2026-10-16에 없앴다). 규칙이 `isSignedIn()` 하나였을 때는 로그인한 누구나 타인 명의로,
   * 첨부 개수·본문 길이 제한 없이 그 연쇄를 무제한 유발할 수 있었다 (2026-08-14 감사 발견 1).
   *
   * 호출 '횟수' 상한은 Rules로 표현할 수 없어 트리거 안의 일일 쿼터가 맡는다. 여기서는
   * 한 번의 쓰기가 시킬 수 있는 일의 크기와 명의를 검증한다.
   */
  it('11. 의견 생성 — 명의 위조·첨부 과다·AI 필드 선점 차단', async () => {
    const author = setupContext('user_A', { role: 'member', orgId: 'org-A' }).firestore();
    const base = {
      message: '건의드립니다',
      imageUrls: [] as string[],
      userEmail: 'a@example.com',
      userName: '사용자A',
      organizationId: 'org-A',
      authorUid: 'user_A',
      status: 'unread',
    };

    // (1) 정상 경로(FeedbackForm이 보내는 모양) → 허용. 이게 막히면 의견 기능이 죽는다.
    await assertSucceeds(author.collection('feedbacks').doc('fb_ok').set(base));

    // (2) 첨부 3개까지 → 허용 (트리거 fetchPromptImages의 maxImages와 같은 값)
    await assertSucceeds(author.collection('feedbacks').doc('fb_img3').set({
      ...base, imageUrls: ['https://a/1.jpg', 'https://a/2.jpg', 'https://a/3.jpg'],
    }));

    // (3) 타인 명의로 심기 → 차단
    await assertFails(author.collection('feedbacks').doc('fb_forged').set({ ...base, authorUid: 'user_B' }));

    // (4) 첨부 4개 이상 → 차단 (쓰기 1건이 시키는 다운로드·토큰 비용의 상한)
    await assertFails(author.collection('feedbacks').doc('fb_img4').set({
      ...base, imageUrls: ['https://a/1.jpg', 'https://a/2.jpg', 'https://a/3.jpg', 'https://a/4.jpg'],
    }));

    // (5) 본문 길이 상한 초과 → 차단
    await assertFails(author.collection('feedbacks').doc('fb_long').set({ ...base, message: 'x'.repeat(5001) }));

    // (6) AI·답변 필드 선점 → 차단 (답변 이력이 사용자 입력으로 오염되는 것을 막는다)
    await assertFails(author.collection('feedbacks').doc('fb_ai').set({ ...base, aiDraft: '내가 쓴 초안' }));
    await assertFails(author.collection('feedbacks').doc('fb_reply').set({ ...base, reply: '처리 완료' }));

    // (7) 읽기는 여전히 superAdmin 전용 — 작성자 본인도 못 읽는다
    await assertFails(author.collection('feedbacks').doc('fb_ok').get());
  });

  it('22. 기관 신청서(orgApplications) — 클라이언트에는 열려 있지 않다', async () => {
    // 이 컬렉션은 신청자 이메일·연락처가 담긴 개인정보인데, 규칙이
    // `applicantEmail == request.auth.token.email`이었다. 그 조건은 **토큰에 email이 없으면
    // null == null로 통과**하고(익명 로그인이 켜져 있던 동안 그런 토큰을 발급할 수 있었다),
    // 정작 쓰는 곳이 없다 — 접수는 비인증 콜러블(Admin SDK)이 하고 심사 화면도 읽지 않는다.
    // 그래서 클라이언트 경로를 닫았다. 다시 열리면 이 테스트가 실패한다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('orgApplications').doc('app_kim').set({
        applicantEmail: 'kim@a.or.kr',
        orgName: '가나복지관',
        phone: '010-1111-2222',
        status: 'pending',
      });
    });

    const kim = setupContext('uid_kim', { email: 'kim@a.or.kr' }).firestore();
    const noEmail = setupContext('uid_noemail', {}).firestore();
    const superAdmin = setupContext('uid_root', { role: 'superAdmin' }).firestore();

    // (1) 본인 이메일이 일치해도 읽지 못한다 — 클라이언트가 쓰지 않는 경로다
    await assertFails(kim.collection('orgApplications').doc('app_kim').get());
    // (2) email 클레임이 없는 토큰도 못 읽는다 (null == null 통과 경로 차단)
    await assertFails(noEmail.collection('orgApplications').doc('app_kim').get());
    // (3) 심사는 superAdmin이 하므로 읽기는 남긴다
    await assertSucceeds(superAdmin.collection('orgApplications').doc('app_kim').get());

    // (4) 생성은 아무도 못 한다 — 접수는 Admin SDK(submitOrgApplication) 경로뿐이다
    await assertFails(kim.collection('orgApplications').doc('app_new').set({
      applicantEmail: 'kim@a.or.kr', orgName: '새복지관', status: 'pending',
    }));
    // email 없는 토큰이 applicantEmail을 비워 밀어 넣는 경로도 막힌다
    await assertFails(noEmail.collection('orgApplications').doc('app_null').set({
      orgName: '이메일없음', status: 'pending',
    }));

    // (5) 심사 결과 변경·삭제도 클라이언트에서는 불가 — superAdmin도 Admin SDK로 한다
    await assertFails(kim.collection('orgApplications').doc('app_kim').update({ status: 'approved' }));
    await assertFails(superAdmin.collection('orgApplications').doc('app_kim').update({ status: 'approved' }));
    await assertFails(superAdmin.collection('orgApplications').doc('app_kim').delete());
  });

  it('23. users/{uid}/private — superAdmin도 예외가 아니다 (11번 보완)', async () => {
    // 11번이 본인·같은 기관 멤버 차단을 이미 고정한다. 여기서 더하는 것은 **superAdmin**이다 —
    // 전체 데이터 읽기 권한을 가진 역할이라 "관리자니까 열어 준다"로 뚫리기 쉬운 자리인데,
    // 이 컬렉션은 Google OAuth 리프레시 토큰이라 열리면 계정 임퍼소네이션이 된다
    // (2026-07-10 감사 #4). 부모 문서 읽기가 정상임도 함께 고정해, private만 닫힌 것임을 밝힌다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('users').doc('uid_owner').set({ email: 'o@a.or.kr', organizationId: 'org-A' });
      await db.collection('users').doc('uid_owner').collection('private').doc('googleOauth').set({
        refreshToken: 'SECRET',
      });
    });

    const owner = setupContext('uid_owner', { orgId: 'org-A' }).firestore();
    const sameOrg = setupContext('uid_peer', { orgId: 'org-A' }).firestore();
    const superAdmin = setupContext('uid_root', { role: 'superAdmin' }).firestore();

    const path = (db: typeof owner) =>
      db.collection('users').doc('uid_owner').collection('private').doc('googleOauth');

    // 본인조차 읽을 수 없다 — 토큰은 서버만 만진다
    await assertFails(path(owner).get());
    await assertFails(path(sameOrg).get());
    await assertFails(path(superAdmin).get());

    // 쓰기도 전면 차단 (본인 명의로도 심을 수 없다)
    await assertFails(path(owner).set({ refreshToken: 'INJECTED' }));
    await assertFails(path(superAdmin).set({ refreshToken: 'INJECTED' }));

    // 부모 문서 읽기는 여전히 정상 — private만 닫힌 것이다
    await assertSucceeds(owner.collection('users').doc('uid_owner').get());
  });

  it('24. organizations 하위 컬렉션 — 읽기는 멤버, 쓰기는 관리자(stats는 서버 전용)', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('organizations').doc('org-A').set({ name: '가나복지관', status: 'approved' });
      await db.collection('organizations').doc('org-A').collection('customHolidays').doc('h1').set({ date: '2026-09-01' });
      await db.collection('organizations').doc('org-A').collection('preRegistered').doc('p1').set({ email: 'new@a.or.kr' });
      await db.collection('organizations').doc('org-A').collection('stats').doc('s1').set({ totalLogs: 10 });
    });

    const employee = setupContext('uid_emp', { orgId: 'org-A', role: 'employee' }).firestore();
    const orgAdmin = setupContext('uid_adm', { orgId: 'org-A', role: 'admin' }).firestore();
    const otherOrg = setupContext('uid_out', { orgId: 'org-B', role: 'admin' }).firestore();
    const sub = (db: typeof employee, name: string, id: string) =>
      db.collection('organizations').doc('org-A').collection(name).doc(id);

    // 커스텀 휴일 — 멤버 읽기, 관리자 쓰기
    await assertSucceeds(sub(employee, 'customHolidays', 'h1').get());
    await assertFails(sub(otherOrg, 'customHolidays', 'h1').get());
    await assertFails(sub(employee, 'customHolidays', 'h2').set({ date: '2026-09-02' }));
    await assertSucceeds(sub(orgAdmin, 'customHolidays', 'h2').set({ date: '2026-09-02' }));

    // 사전 등록 — 아직 가입하지 않은 사람의 이름·이메일 명단이라 관리자만 읽는다(2026-12-13 보안 점검 12번)
    await assertFails(sub(employee, 'preRegistered', 'p1').get());
    await assertSucceeds(sub(orgAdmin, 'preRegistered', 'p1').get());
    await assertFails(sub(otherOrg, 'preRegistered', 'p1').get());
    await assertSucceeds(sub(orgAdmin, 'preRegistered', 'p2').set({ email: 'x@a.or.kr' }));
    await assertFails(sub(employee, 'preRegistered', 'p3').set({ email: 'y@a.or.kr' }));

    // 집계 통계 — 읽기는 멤버, 쓰기는 아무도 못 한다(Cloud Functions 전용)
    await assertSucceeds(sub(employee, 'stats', 's1').get());
    await assertFails(sub(otherOrg, 'stats', 's1').get());
    await assertFails(sub(orgAdmin, 'stats', 's1').update({ totalLogs: 999 }));
  });

  it('24-1. organizations/{orgId}/private — 신청자 연락처는 운영자만 읽고 아무도 쓰지 못한다(12-13 보안 점검 11번)', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('organizations').doc('org-A').set({ name: '가나복지관', status: 'approved' });
      await db.collection('organizations').doc('org-A').collection('private').doc('applicant')
        .set({ applicantName: '홍길동', applicantPhone: '010-0000-0000' });
    });

    const employee = setupContext('uid_emp', { orgId: 'org-A', role: 'employee' }).firestore();
    const orgAdmin = setupContext('uid_adm', { orgId: 'org-A', role: 'admin' }).firestore();
    const superAdmin = setupContext('uid_root', { role: 'superAdmin' }).firestore();
    const ref = (db: typeof employee) => db.collection('organizations').doc('org-A').collection('private').doc('applicant');

    await assertFails(ref(employee).get());
    await assertFails(ref(orgAdmin).get());
    await assertSucceeds(ref(superAdmin).get());
    await assertFails(ref(orgAdmin).set({ applicantPhone: '010-1111-1111' }));
    await assertFails(ref(superAdmin).set({ applicantPhone: '010-1111-1111' }));
  });

  it('25. 즐겨찾기·월별 집계·시스템 문서 — 소유자/멤버 경계와 서버 전용 쓰기', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('favorites').doc('f_mine').set({ userId: 'uid_me', label: '집' });
      await db.collection('orgStats').doc('org-A').collection('monthly').doc('2026-08').set({ logs: 5 });
      await db.collection('system').doc('holidays').set({ '2026-09-01': '임시공휴일' });
      await db.collection('system').doc('secretConfig').set({ token: 'SECRET' });
    });

    const me = setupContext('uid_me', { orgId: 'org-A' }).firestore();
    const other = setupContext('uid_other', { orgId: 'org-A' }).firestore();
    const superAdmin = setupContext('uid_root', { role: 'superAdmin' }).firestore();

    // 즐겨찾기 — 같은 기관이어도 남의 것은 못 읽고 못 지운다 (주소는 개인 정보다)
    await assertSucceeds(me.collection('favorites').doc('f_mine').get());
    await assertFails(other.collection('favorites').doc('f_mine').get());
    await assertFails(other.collection('favorites').doc('f_mine').delete());
    await assertSucceeds(me.collection('favorites').doc('f_mine').delete());
    // 명의 위조 생성 차단
    await assertFails(other.collection('favorites').doc('f_forge').set({ userId: 'uid_me', label: '위조' }));

    // --- 저장 모양 상한 ---
    // 로그인만 하면 자기 uid로 문서를 만들 수 있는 유일한 컬렉션이라, 한 문서가 얼마나
    // 커질 수 있는지를 못박는다(개수 상한은 Rules로 표현할 수 없다).
    const ok = { userId: 'uid_me', name: '김OO 어르신 댁', destination: '서울시 중구 세종대로 110', createdAt: new Date() };
    // (1) 정상 저장은 통과한다 — 상한이 정상 입력을 막으면 안 된다
    await assertSucceeds(me.collection('favorites').doc('f_ok').set(ok));
    await assertSucceeds(me.collection('favorites').doc('f_ok2').set({
      ...ok, address: '서울시 중구 세종대로 110', purpose: '가정방문', organizationId: 'org-A',
    }));
    // (2) 열거에 없는 필드는 거부 — 즐겨찾기를 임의 데이터 보관함으로 쓰지 못한다
    await assertFails(me.collection('favorites').doc('f_extra').set({ ...ok, blob: 'x'.repeat(1000) }));
    // (3) 과대 문자열 거부 (문서 하나에 1MB를 담는 경로)
    await assertFails(me.collection('favorites').doc('f_big').set({ ...ok, destination: 'x'.repeat(501) }));
    await assertFails(me.collection('favorites').doc('f_big2').set({ ...ok, name: 'x'.repeat(501) }));
    await assertFails(me.collection('favorites').doc('f_big3').set({ ...ok, address: 'x'.repeat(501) }));
    // (4) 타입 위조 거부
    await assertFails(me.collection('favorites').doc('f_type').set({ ...ok, name: 12345 }));

    // (5) 남의 목록으로 항목을 옮기지 못한다 — 이전에는 기존 문서의 userId만 봐서,
    //     자기 즐겨찾기의 userId를 남의 uid로 바꿔 그 사람 목록에 심을 수 있었다
    await assertFails(me.collection('favorites').doc('f_ok').update({ userId: 'uid_other' }));
    await assertSucceeds(me.collection('favorites').doc('f_ok').update({ name: '이름만 수정' }));

    // 자주 쓰는 운행 목적 — 즐겨찾기와 같은 개인 범위
    const purpose = { userId: 'uid_me', text: '가정방문', organizationId: 'org-A', createdAt: new Date() };
    await assertSucceeds(me.collection('favoritePurposes').doc('p_ok').set(purpose));
    await assertSucceeds(me.collection('favoritePurposes').where('userId', '==', 'uid_me').get());
    // 같은 기관이어도 남의 목록은 못 읽고 못 지운다
    await assertFails(other.collection('favoritePurposes').doc('p_ok').get());
    await assertFails(other.collection('favoritePurposes').where('userId', '==', 'uid_me').get());
    await assertFails(other.collection('favoritePurposes').doc('p_ok').delete());
    // 명의 위조·열거 밖 필드·빈 문구·과대 문구·타입 위조 거부
    await assertFails(other.collection('favoritePurposes').doc('p_forge').set(purpose));
    await assertFails(me.collection('favoritePurposes').doc('p_extra').set({ ...purpose, blob: 'x' }));
    await assertFails(me.collection('favoritePurposes').doc('p_empty').set({ ...purpose, text: '' }));
    await assertFails(me.collection('favoritePurposes').doc('p_big').set({ ...purpose, text: 'x'.repeat(101) }));
    await assertFails(me.collection('favoritePurposes').doc('p_type').set({ ...purpose, text: 12345 }));
    // 수정 경로는 열지 않는다 (화면은 추가·삭제만)
    await assertFails(me.collection('favoritePurposes').doc('p_ok').update({ text: '바꾼 목적' }));
    await assertSucceeds(me.collection('favoritePurposes').doc('p_ok').delete());

    // 월별 집계 — 멤버 읽기 가능, 클라이언트 쓰기는 전면 차단
    await assertSucceeds(me.collection('orgStats').doc('org-A').collection('monthly').doc('2026-08').get());
    await assertFails(me.collection('orgStats').doc('org-A').collection('monthly').doc('2026-08').update({ logs: 99 }));
    // 타 기관 집계는 못 읽는다
    const outsider = setupContext('uid_b', { orgId: 'org-B' }).firestore();
    await assertFails(outsider.collection('orgStats').doc('org-A').collection('monthly').doc('2026-08').get());

    // system — holidays만 로그인 사용자에게 열려 있고, 나머지 문서는 superAdmin 전용
    await assertSucceeds(me.collection('system').doc('holidays').get());
    await assertFails(me.collection('system').doc('secretConfig').get());
    await assertSucceeds(superAdmin.collection('system').doc('secretConfig').get());
    // 공휴일도 클라이언트가 고칠 수는 없다
    await assertFails(superAdmin.collection('system').doc('holidays').update({ hacked: true }));
  });

  it('26. 관리자의 주유·충전 기록 정정 — 같은 기관만, 행위자 스탬프는 위조 불가', async () => {
    // 관리자가 직원 기록의 금액을 고치는 길은 Rules에 원래 열려 있었고(isOrgAdmin 분기),
    // 화면에도 열렸다. 그래서 '누가 고쳤나'(lastEditedByUid)가 신뢰할 수 있어야 한다 —
    // 남의 명의로 심을 수 있으면 흔적이 오히려 거짓말이 된다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('fuelLogs').doc('f_emp').set({
        organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'emp_1',
        date: '2026-09-01', meterReading: 51000, fuelAmount: 40, fuelCost: 60000,
      });
      await db.collection('hipassCharges').doc('h_emp').set({
        organizationId: 'org-A', cardId: 'c_A', chargerUid: 'emp_1',
        date: '2026-09-01', chargeAmount: 50000, balanceBefore: 10000, balanceAfter: 60000,
      });
    });

    const adminA = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const adminB = setupContext('admin_B', { role: 'admin', orgId: 'org-B' }).firestore();
    const empDb = setupContext('emp_1', { role: 'employee', orgId: 'org-A' }).firestore();

    // 같은 기관 관리자: 직원 기록의 금액을 정정하면서 자기 uid를 남긴다
    await assertSucceeds(adminA.collection('fuelLogs').doc('f_emp').update({
      fuelAmount: 30, fuelCost: 45000, lastEditedByUid: 'admin_A',
    }));
    await assertSucceeds(adminA.collection('hipassCharges').doc('h_emp').update({
      chargeAmount: 30000, balanceAfter: 40000, lastEditedByUid: 'admin_A',
    }));

    // 타인 명의 스탬프는 거부된다 — 관리자도, 작성자 본인도 예외가 아니다.
    // (검사는 '스탬프 값이 바뀔 때'만 돈다. 이미 박혀 있는 값을 그대로 다시 쓰는 것은
    //  변경이 아니라 통과하며, 이는 actorStampValid의 의도된 설계다 — 스탬프를 심지 않는
    //  옛 경로가 통째로 막히지 않게 하려고 그렇게 두었다.)
    await assertFails(adminA.collection('fuelLogs').doc('f_emp').update({
      fuelCost: 10000, lastEditedByUid: 'emp_1',
    }));
    await assertFails(empDb.collection('fuelLogs').doc('f_emp').update({
      fuelCost: 10000, lastEditedByUid: 'admin_B',
    }));
    await assertFails(adminA.collection('hipassCharges').doc('h_emp').update({
      chargeAmount: 10000, lastEditedByUid: 'emp_1',
    }));

    // 타 기관 관리자는 애초에 손대지 못한다
    await assertFails(adminB.collection('fuelLogs').doc('f_emp').update({
      fuelCost: 1, lastEditedByUid: 'admin_B',
    }));
    await assertFails(adminB.collection('hipassCharges').doc('h_emp').update({
      chargeAmount: 1, lastEditedByUid: 'admin_B',
    }));

    // 스탬프를 건드리지 않는 수정은 여전히 통과한다 — 스탬프를 심지 않는 옛 경로가
    // 통째로 막히면 안 된다(actorStampValid가 '변경될 때만' 검사하는 이유).
    await assertSucceeds(empDb.collection('fuelLogs').doc('f_emp').update({ notes: '영수증 재확인' }));

    // 그리고 **가장 흔한 경로** — 직원이 자기 기록을 고치며 자기 uid를 남기는 것 — 은
    // 반드시 열려 있어야 한다. 여기가 막히면 주유 탭의 본인 수정이 통째로 죽는다.
    await assertSucceeds(empDb.collection('fuelLogs').doc('f_emp').update({
        fuelCost: 55000, lastEditedByUid: 'emp_1',
    }));
    await assertSucceeds(empDb.collection('hipassCharges').doc('h_emp').update({
        chargeAmount: 20000, lastEditedByUid: 'emp_1',
    }));

    // 주유원 변경(2026-12-07) — 관리자 수정 화면이 driverUid·driverName을 같은 기관 직원으로 바꾼다.
    // 직원 본인은 여전히 못 바꾼다: 남의 이름으로 기록을 넘기거나 남의 기록을 자기 것으로 가져오면 안 된다.
    await assertFails(empDb.collection('fuelLogs').doc('f_emp').update({
        driverUid: 'emp_2', driverName: '이직원', lastEditedByUid: 'emp_1',
    }));
    await assertSucceeds(adminA.collection('fuelLogs').doc('f_emp').update({
        driverUid: 'emp_2', driverName: '이직원', lastEditedByUid: 'admin_A',
    }));
    // 넘겨준 뒤에는 원래 직원은 그 기록을 고칠 수 없다(작성자 분기는 driverUid로 판정)
    await assertFails(empDb.collection('fuelLogs').doc('f_emp').update({ notes: '내 기록 아님' }));
  });

  it('27. 하이패스 카드 잔액 — 서버가 소유한다 (직원은 쓰지 못하고, 관리자도 음수는 못 넣는다)', async () => {
    // 종전에는 "소속 기관 멤버가 balance만 갱신 가능" 분기가 있었다. 충전·사용·삭제 복원·
    // 관리자 정정이 모두 클라이언트에서 잔액을 계산해 덮어썼기 때문인데, 그 분기는
    // **기록 하나 없이 임의의 값을 넣는 길**이기도 했다(2026-09-12 감사 부록).
    // 이제 잔액은 트리거가 기록에서 파생시킨다 — 여기서는 그 경계만 지킨다.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('hipassCards').doc('card_A').set({
        organizationId: 'org-A', cardNumber: '1111', vehicleId: 'v_A', balance: 10000,
      });
    });

    const empDb = setupContext('emp_1', { role: 'employee', orgId: 'org-A' }).firestore();
    const adminA = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const adminB = setupContext('admin_B', { role: 'admin', orgId: 'org-B' }).firestore();

    // 직원은 잔액을 쓸 수 없다 — 값이 그럴듯해도(충전만큼 더한 값) 막힌다.
    await assertFails(empDb.collection('hipassCards').doc('card_A').update({ balance: 60000 }));
    // 잔액을 0으로 만드는 것도, 다른 필드에 얹어 슬쩍 넣는 것도 마찬가지다.
    await assertFails(empDb.collection('hipassCards').doc('card_A').update({ balance: 0 }));
    await assertFails(empDb.collection('hipassCards').doc('card_A').update({ balance: 99999, memo: '메모' }));

    // 관리자는 [하이패스 관리]에서 실물 카드와 맞추는 수동 입력이 필요하므로 열어 둔다.
    await assertSucceeds(adminA.collection('hipassCards').doc('card_A').update({
      cardNumber: '1111', vehicleId: 'v_A', balance: 25000, memo: '실물 확인',
      organizationId: 'org-A', lastEditedByUid: 'admin_A',
    }));
    // 다만 음수는 막는다 — 사람이 값을 넣는 유일한 경로가 여기라, 여기서 막지 않으면
    // 화면과 Rules가 전제하는 `>= 0`이 깨진다.
    await assertFails(adminA.collection('hipassCards').doc('card_A').update({ balance: -1, lastEditedByUid: 'admin_A' }));

    // 타 기관 관리자는 애초에 손대지 못한다.
    await assertFails(adminB.collection('hipassCards').doc('card_A').update({ balance: 1, lastEditedByUid: 'admin_B' }));

    // 잔액을 건드리지 않는 수정은 그대로 통과한다(메모·차량 연결 등).
    await assertSucceeds(adminA.collection('hipassCards').doc('card_A').update({ memo: '차량 교체' }));

    // create에도 같은 하한이 걸린다. update에만 걸었을 때는 **처음부터 음수인 카드를
    // 만드는** 길이 남아 있었고, 그러면 update의 방어가 무의미해진다.
    await assertFails(adminA.collection('hipassCards').doc('card_neg').set({
      organizationId: 'org-A', cardNumber: '2222', vehicleId: 'v_B', balance: -5000,
    }));
    await assertSucceeds(adminA.collection('hipassCards').doc('card_new').set({
      organizationId: 'org-A', cardNumber: '2222', vehicleId: 'v_B', balance: 0,
    }));
    // 직원은 카드를 만들 수 없다(종전과 같다 — 음수 가드가 이 경계를 흐리지 않았는지 함께 본다).
    await assertFails(empDb.collection('hipassCards').doc('card_emp').set({
      organizationId: 'org-A', cardNumber: '3333', vehicleId: 'v_C', balance: 1000,
    }));

    // 잔액을 바꾸는 쓰기에는 행위자 스탬프가 필요하다. 두 가지를 동시에 지킨다 —
    // 책임성(누가 손으로 고쳤나)과 **배포 전환 보호**(잔액을 계산해 쓰던 옛 화면은
    // 스탬프를 심지 않으므로 거부된다 → 트리거 증분 위에 얹혀 두 배가 되는 일이 없다).
    // **스탬프가 아직 없는 카드**로 검사한다 — 그것이 배포 시점의 실제 상태다
    // (이 필드는 이번 변경에서 처음 쓰인다). card_A는 위에서 이미 스탬프가 박혔고,
    // `request.resource.data`는 병합 결과라 그 카드로는 이 경계를 볼 수 없다.
    await assertFails(adminA.collection('hipassCards').doc('card_new').update({ balance: 31000 }));
    await assertFails(adminA.collection('hipassCards').doc('card_new').update({
      balance: 31000, lastEditedByUid: 'someone_else',
    }));
    await assertSucceeds(adminA.collection('hipassCards').doc('card_new').update({
      balance: 31000, lastEditedByUid: 'admin_A',
    }));
  });

  it('28. 운행일지의 하이패스 사용액 — 음수 사용으로 잔액을 불릴 수 없다', async () => {
    // 잔액의 클라이언트 쓰기는 닫혔지만, 서버 트리거가 이 두 값의 차이만큼 카드에서 뺀다.
    // 제약이 없으면 **같은 능력이 다른 문으로 되살아난다** — 사용액을 음수로 적으면 환불이다.
    const empDb = setupContext('emp_1', { role: 'employee', orgId: 'org-A' }).firestore();
    const base = {
      organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'emp_1', createdByUid: 'emp_1',
      startKm: 100, endKm: 150,
    };

    // 정상 사용 — 통과해야 한다(막으면 하이패스 입력이 통째로 죽는다)
    await assertSucceeds(empDb.collection('driveLogs').doc('dl_ok').set({
      ...base, hipassBalanceBefore: 10000, hipassBalanceAfter: 9500,
    }));
    // 하이패스를 쓰지 않은 운행 — 필드가 없어도 통과
    await assertSucceeds(empDb.collection('driveLogs').doc('dl_none').set(base));

    // 사용 후가 사용 전보다 크다 = 음수 사용액 = 임의 충전
    await assertFails(empDb.collection('driveLogs').doc('dl_neg').set({
      ...base, hipassBalanceBefore: 0, hipassBalanceAfter: 1000000,
    }));
    // 음수 값 자체
    await assertFails(empDb.collection('driveLogs').doc('dl_minus').set({
      ...base, hipassBalanceBefore: -1, hipassBalanceAfter: -2,
    }));
    // 한 건의 사용액 상한
    await assertFails(empDb.collection('driveLogs').doc('dl_huge').set({
      ...base, hipassBalanceBefore: 9000000, hipassBalanceAfter: 0,
    }));

    // 수정도 같은 검사를 받는다
    await assertFails(empDb.collection('driveLogs').doc('dl_ok').update({
      hipassBalanceBefore: 0, hipassBalanceAfter: 500000,
    }));
    // 하이패스를 건드리지 않는 수정은 그대로 통과한다
    await assertSucceeds(empDb.collection('driveLogs').doc('dl_ok').update({ notes: '경로 변경' }));
  });

  // 외부 대여 반납 — 운전자가 기관 구성원이 아니라 driverUid를 비운 운행일지를 관리자가 쓴다.
  // Rules는 driverUid의 **존재**만 본다(대리 작성 기능과 같은 판단). 이 전제가 바뀌면 반납이 막힌다.
  it('외부 대여 반납: 관리자는 driverUid가 빈 운행일지를 쓸 수 있고, 작성자 위조는 여전히 막힌다', async () => {
    const adminADb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const payload = {
      organizationId: 'org-A', vehicleId: 'vehicle_A', driverUid: '', driverName: '(외부) 동산 사회복지관 홍길동',
      startKm: 1000, endKm: 1120, driveOrigin: 'external_loan',
      externalLoan: { borrowerOrg: '동산 사회복지관', driverName: '홍길동' },
    };
    await assertSucceeds(adminADb.collection('driveLogs').doc('loan_log').set({ ...payload, createdByUid: 'admin_A' }));
    await assertFails(adminADb.collection('driveLogs').doc('loan_log_forged').set({ ...payload, createdByUid: 'someone_else' }));
  });

  /**
   * 기대 동작 표 (2026-10-17 규칙 감사) — 표 번호마다 허용·거부를 함께 고정한다.
   *
   * 위 테스트들이 이미 정확히 검증하는 항목(#3·#5·#6a·#17·#18a~c 등)은 여기서 다시 만들지 않고
   * 해당 테스트에 표 번호 주석만 달았다. 여기에는 빠져 있던 쪽(허용 대조군, 목록 쿼리, 삭제,
   * 다른 기관 관리자 등)만 둔다.
   *
   * 픽스처: 기관 2개 × (직원 2명 + 기관 관리자 1명) + 전체 관리자 1명. 문서 모양은 src/schemas/를 따른다.
   * 클레임의 직원 역할은 실제 값인 'employee'다(위 테스트의 'member'는 실재하지 않는 값).
   */
  describe('기대 동작 표', () => {
    const ORGS = ['org-A', 'org-B'] as const;
    const at = daysAgo(1);

    const emp = (org: 'A' | 'B', n: 1 | 2) =>
      setupContext(`emp_${org}${n}`, { role: 'employee', orgId: `org-${org}` }).firestore();
    const admin = (org: 'A' | 'B') =>
      setupContext(`admin_${org}`, { role: 'admin', orgId: `org-${org}` }).firestore();
    const superAdmin = () => setupContext('super_1', { role: 'superAdmin' }).firestore();
    const anon = () => testEnv.unauthenticatedContext().firestore();

    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore();
        for (const orgId of ORGS) {
          const o = orgId.slice(-1); // 'A' | 'B'
          await db.collection('organizations').doc(orgId).set({
            name: `기관${o}`, applicantUid: `admin_${o}`, status: 'approved',
          });
          for (const [uid, role] of [[`emp_${o}1`, 'employee'], [`emp_${o}2`, 'employee'], [`admin_${o}`, 'admin']] as const) {
            await db.collection('users').doc(uid).set({
              name: uid, email: `${uid}@example.org`, role, organizationId: orgId, status: 'active',
            });
          }
          await db.collection('vehicles').doc(`v_${o}1`).set({
            organizationId: orgId, name: `차량${o}`, plateNumber: `12가000${o === 'A' ? 1 : 2}`, currentKm: 1000,
          });
          // 운행일지 — 직원 1·2가 각자 작성(작성자 = 대표 운전자)
          for (const n of [1, 2] as const) {
            await db.collection('driveLogs').doc(`dl_${o}${n}`).set({
              organizationId: orgId, vehicleId: `v_${o}1`,
              driverUid: `emp_${o}${n}`, driverName: `emp_${o}${n}`, createdByUid: `emp_${o}${n}`,
              timestamp: at, date: '2026-10-01', startKm: 1000 + n * 10, endKm: 1005 + n * 10,
              purpose: '가정방문', destination: '복지관',
            });
            await db.collection('reservations').doc(`res_${o}${n}`).set({
              organizationId: orgId, vehicleId: `v_${o}1`, date: '2026-10-20',
              startTime: n === 1 ? '09:00' : '13:00', endTime: n === 1 ? '11:00' : '15:00',
              reservedByUid: `emp_${o}${n}`, reservedByName: `emp_${o}${n}`, status: 'reserved',
              purpose: '외근', destination: '구청',
            });
          }
        }
        await db.collection('users').doc('super_1').set({
          name: '운영자', email: 'super_1@example.org', role: 'superAdmin', organizationId: null,
        });
        // 기관에 소속된 채로 지정된 전체 관리자 — addSuperAdmin은 organizationId를 지우지 않는다
        await db.collection('users').doc('super_inorg').set({
          name: '운영자(기관 소속)', email: 'super_inorg@example.org', role: 'superAdmin', organizationId: 'org-A',
        });
        // 규칙에 match가 없는 서버 전용 컬렉션 (기본 거부)
        await db.collection('_health').doc('ping').set({ at });
        await db.collection('_rateLimits').doc('k1').set({ count: 1 });
      });
    });

    it('#1 로그인 안 한 사람은 표의 컬렉션을 읽지도 쓰지도 못한다', async () => {
      const db = anon();
      await assertFails(db.collection('users').doc('emp_A1').get());
      await assertFails(db.collection('organizations').doc('org-A').get());
      await assertFails(db.collection('vehicles').doc('v_A1').get());
      await assertFails(db.collection('driveLogs').doc('dl_A1').get());
      await assertFails(db.collection('reservations').doc('res_A1').get());
      // 목록 쿼리도 기관 필터를 붙여 봐야 소용없다
      await assertFails(db.collection('driveLogs').where('organizationId', '==', 'org-A').get());

      await assertFails(db.collection('users').doc('anon_new').set({ email: 'x@example.org' }));
      await assertFails(db.collection('users').doc('emp_A1').update({ phone: '010-0000-0000' }));
      await assertFails(db.collection('organizations').doc('org-A').update({ name: '변경' }));
      await assertFails(db.collection('vehicles').doc('v_A1').update({ name: '변경' }));
      await assertFails(db.collection('driveLogs').doc('dl_anon').set({
        organizationId: 'org-A', vehicleId: 'v_A1', driverUid: 'emp_A1', createdByUid: 'emp_A1',
      }));
      await assertFails(db.collection('driveLogs').doc('dl_A1').update({ purpose: '변경' }));
      await assertFails(db.collection('reservations').doc('res_A1').update({ status: 'cancelled' }));
      await assertFails(db.collection('reservations').doc('res_A1').delete());
    });

    it('#2 직원은 자기 기관 차량을 읽을 수 있다 (단건·목록)', async () => {
      const db = emp('A', 1);
      await assertSucceeds(db.collection('vehicles').doc('v_A1').get());
      await assertSucceeds(db.collection('vehicles').where('organizationId', '==', 'org-A').get());
    });

    it('#4 직원은 다른 기관 운행일지·차량을 읽을 수 없다 (목록 쿼리 포함)', async () => {
      const db = emp('A', 1);
      await assertFails(db.collection('driveLogs').doc('dl_B1').get());
      await assertFails(db.collection('vehicles').doc('v_B1').get());
      await assertFails(db.collection('driveLogs').where('organizationId', '==', 'org-B').get());
      await assertFails(db.collection('vehicles').where('organizationId', '==', 'org-B').get());
      // 기관 필터가 없는 목록은 다른 기관 문서가 섞이므로 거부된다
      await assertFails(db.collection('driveLogs').get());
    });

    it('#6b 대표 운전자 지정 — 같은 기관 다른 직원 허용, 다른 기관 uid도 현재는 허용(구성원 확인 없음)', async () => {
      const db = emp('A', 1);
      const base = { organizationId: 'org-A', vehicleId: 'v_A1', createdByUid: 'emp_A1', startKm: 1100, endKm: 1110 };
      await assertSucceeds(db.collection('driveLogs').doc('dl_6b_same').set({ ...base, driverUid: 'emp_A2' }));
      // 표 개정: 막으려면 get()으로 users를 읽어야 해 저장마다 읽기 비용이 는다. 현행 동작을 기록해 둔다.
      await assertSucceeds(db.collection('driveLogs').doc('dl_6b_other').set({ ...base, driverUid: 'emp_B1' }));
    });

    it('#7 직원은 같은 기관 다른 직원이 작성한 운행일지를 수정·삭제할 수 없다', async () => {
      const db = emp('A', 1);
      await assertFails(db.collection('driveLogs').doc('dl_A2').update({ purpose: '침범' }));
      await assertFails(db.collection('driveLogs').doc('dl_A2').delete());
      // 대조군: 자기가 작성한 일지는 수정할 수 있다
      await assertSucceeds(db.collection('driveLogs').doc('dl_A1').update({ purpose: '수정', lastEditedByUid: 'emp_A1' }));
    });

    it('#8 직원은 같은 기관 다른 직원의 운행일지를 읽을 수 있다 (현행 유지 — 출발 km·직전 운행 조회의 전제)', async () => {
      const db = emp('A', 1);
      await assertSucceeds(db.collection('driveLogs').doc('dl_A2').get());
      // 화면은 기관+차량 조건의 목록 쿼리로 직전 기록을 찾는다(getLastVehicleEndKm 등)
      await assertSucceeds(
        db.collection('driveLogs').where('organizationId', '==', 'org-A').where('vehicleId', '==', 'v_A1').get()
      );
    });

    it('#9 직원은 차량을 등록·수정·삭제할 수 없다 (관리자는 가능)', async () => {
      const db = emp('A', 1);
      const vehicle = { organizationId: 'org-A', name: '새 차량', plateNumber: '34나5678', currentKm: 0 };
      await assertFails(db.collection('vehicles').doc('v_emp').set(vehicle));
      await assertFails(db.collection('vehicles').doc('v_A1').update({ name: '이름 변경' }));
      await assertFails(db.collection('vehicles').doc('v_A1').update({ currentKm: 1200 }));
      await assertFails(db.collection('vehicles').doc('v_A1').delete());
      // 대조군
      const adminDb = admin('A');
      await assertSucceeds(adminDb.collection('vehicles').doc('v_admin').set(vehicle));
      await assertSucceeds(adminDb.collection('vehicles').doc('v_A1').update({ name: '이름 변경' }));
    });

    it('#10 직원·관리자는 자기 문서의 역할을 올리거나 기관을 바꿀 수 없다 (탈퇴·자기 강등은 허용)', async () => {
      const empDb = emp('A', 1);
      const self = empDb.collection('users').doc('emp_A1');
      // 본인 이름 고치기(더보기) — 본인 것만 된다
      await assertSucceeds(self.update({ name: '새이름', lastEditedByUid: 'emp_A1' }));
      await assertFails(empDb.collection('users').doc('admin_A').update({ name: '새이름', lastEditedByUid: 'emp_A1' }));
      await assertFails(self.update({ role: 'admin' }));
      await assertFails(self.update({ role: 'superAdmin' }));
      await assertFails(self.update({ organizationId: 'org-B' }));
      await assertFails(self.update({ status: 'disabled' }));
      // 탈퇴 분기: 기관을 비우고 employee로 — 허용 (clearUserOrganization)
      await assertSucceeds(self.update({ organizationId: null, role: 'employee' }));

      const adminDb = admin('A');
      const adminSelf = adminDb.collection('users').doc('admin_A');
      await assertFails(adminSelf.update({ role: 'superAdmin' }));
      await assertFails(adminSelf.update({ organizationId: 'org-B' }));
      // 표 정밀화(b): 관리자는 자기 역할을 낮출 수 있다 — 권한 상승이 아니다
      await assertSucceeds(adminSelf.update({ role: 'employee' }));
    });

    it('#11 기관 관리자는 자기 기관 운행일지를 읽고 수정할 수 있다', async () => {
      const db = admin('A');
      await assertSucceeds(db.collection('driveLogs').doc('dl_A1').get());
      await assertSucceeds(db.collection('driveLogs').where('organizationId', '==', 'org-A').get());
      await assertSucceeds(db.collection('driveLogs').doc('dl_A1').update({ purpose: '정정', lastEditedByUid: 'admin_A' }));
    });

    it('#12 기관 관리자는 다른 기관 데이터를 읽거나 쓸 수 없다', async () => {
      const db = admin('A');
      await assertFails(db.collection('driveLogs').doc('dl_B1').get());
      await assertFails(db.collection('vehicles').doc('v_B1').get());
      await assertFails(db.collection('reservations').doc('res_B1').get());
      await assertFails(db.collection('users').doc('emp_B1').get());
      await assertFails(db.collection('driveLogs').where('organizationId', '==', 'org-B').get());

      await assertFails(db.collection('driveLogs').doc('dl_B1').update({ purpose: '침범' }));
      await assertFails(db.collection('driveLogs').doc('dl_B1').delete());
      await assertFails(db.collection('vehicles').doc('v_B1').update({ name: '침범' }));
      await assertFails(db.collection('reservations').doc('res_B1').update({ status: 'cancelled' }));
      await assertFails(db.collection('users').doc('emp_B1').update({ role: 'admin' }));
      await assertFails(db.collection('driveLogs').doc('dl_into_B').set({
        organizationId: 'org-B', vehicleId: 'v_B1', driverUid: 'admin_A', createdByUid: 'admin_A',
      }));
      await assertFails(db.collection('vehicles').doc('v_into_B').set({
        organizationId: 'org-B', name: '침범', plateNumber: '00가0000', currentKm: 0,
      }));
    });

    it('#13 기관 관리자는 같은 기관 직원의 역할을 admin·employee로만 바꿀 수 있다', async () => {
      const db = admin('A');
      await assertSucceeds(db.collection('users').doc('emp_A1').update({ role: 'admin', lastEditedByUid: 'admin_A' }));
      await assertSucceeds(db.collection('users').doc('emp_A1').update({ role: 'employee', lastEditedByUid: 'admin_A' }));
      await assertFails(db.collection('users').doc('emp_A2').update({ role: 'superAdmin' }));
      await assertFails(db.collection('users').doc('emp_A2').update({ organizationId: 'org-B' }));
    });

    it('#13 기관 관리자도 직원의 활성 상태(status·disabledAt)는 직접 못 바꾼다 — 콜러블 전용', async () => {
      // 활성/비활성은 Auth 계정 차단과 함께 바뀌어야 한다(disableUser·enableUser).
      // 문서만 'active'로 고치면 목록은 활성인데 로그인은 auth/user-disabled로 막힌다(2026-11-18).
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('users').doc('emp_A2').update({ status: 'disabled', disabledAt: new Date() });
      });
      const db = admin('A');
      // 비활성 → 활성 (이번 사고의 경로)
      await assertFails(db.collection('users').doc('emp_A2').update({ status: 'active', disabledAt: null, lastEditedByUid: 'admin_A' }));
      await assertFails(db.collection('users').doc('emp_A2').update({ disabledAt: null, lastEditedByUid: 'admin_A' }));
      // 활성 → 비활성
      await assertFails(db.collection('users').doc('emp_A1').update({ status: 'disabled', lastEditedByUid: 'admin_A' }));
      await assertFails(db.collection('users').doc('emp_A1').update({ disabledAt: new Date(), lastEditedByUid: 'admin_A' }));
      // 다른 필드(이름)는 그대로 고칠 수 있다
      await assertSucceeds(db.collection('users').doc('emp_A1').update({ name: '바뀐이름', lastEditedByUid: 'admin_A' }));
    });

    it('#13 기관 관리자는 자기 기관에 소속된 전체 관리자를 강등·비활성화할 수 없다', async () => {
      // addSuperAdmin은 organizationId를 지우지 않아 기관 소속 전체 관리자가 생긴다.
      // 2단계 분류 (a) 규칙 문제 후보 — users update의 관리자 분기에 대상 역할 조건이 없다.
      const db = admin('A');
      await assertFails(db.collection('users').doc('super_inorg').update({ role: 'employee' }));
      await assertFails(db.collection('users').doc('super_inorg').update({ status: 'disabled' }));
    });

    it('#15 전체 관리자는 모든 기관의 운행일지·차량·예약을 직접 조회할 수 있다 (현행 유지 — 테스트 모드의 전제)', async () => {
      const db = superAdmin();
      await assertSucceeds(db.collection('driveLogs').doc('dl_B1').get());
      await assertSucceeds(db.collection('vehicles').doc('v_A1').get());
      await assertSucceeds(db.collection('reservations').doc('res_B2').get());
      await assertSucceeds(db.collection('driveLogs').where('organizationId', '==', 'org-B').get());
      await assertSucceeds(db.collection('driveLogs').get());
    });

    it('#16 직원은 자기 기관 예약 현황을 읽을 수 있다 (단건·목록)', async () => {
      const db = emp('A', 1);
      await assertSucceeds(db.collection('reservations').doc('res_A2').get());
      await assertSucceeds(
        db.collection('reservations').where('organizationId', '==', 'org-A').where('date', '==', '2026-10-20').get()
      );
    });

    it('#19 직원은 다른 직원의 예약을 수정·취소할 수 없다 (기관 관리자는 가능)', async () => {
      const db = emp('A', 1);
      const others = db.collection('reservations').doc('res_A2');
      await assertFails(others.update({ status: 'cancelled' }));
      await assertFails(others.update({ purpose: '침범' }));
      await assertFails(others.delete());
      await assertSucceeds(admin('A').collection('reservations').doc('res_A2').update({ status: 'cancelled' }));
    });

    it('#20 직원은 예약 수정 시 예약자를 다른 사람으로 바꿀 수 없다', async () => {
      const db = emp('A', 1);
      const mine = db.collection('reservations').doc('res_A1');
      await assertFails(mine.update({ reservedByUid: 'emp_A2' }));
      await assertFails(mine.update({ reservedByUid: 'emp_A2', reservedByName: 'emp_A2' }));
      // 대조군: 정책과 무관한 정보 수정은 허용
      await assertSucceeds(mine.update({ purpose: '외근(변경)' }));
    });

    it('#21 규칙에 없는 서버 전용 컬렉션(_health·_rateLimits)은 누구도 접근할 수 없다', async () => {
      for (const db of [emp('A', 1), admin('A'), superAdmin()]) {
        await assertFails(db.collection('_health').doc('ping').get());
        await assertFails(db.collection('_rateLimits').doc('k1').get());
        await assertFails(db.collection('_health').doc('ping').set({ at }));
        await assertFails(db.collection('_rateLimits').doc('k2').set({ count: 0 }));
      }
    });
  });

  // 직원 화면 더보기 › 기관 나가기 — 문서 삭제는 superAdmin 전용이라 본인은 소속만 비우는 update 분기를 쓴다.
  // (예전 화면은 deleteDoc을 불러 직원이 항상 permission-denied를 받았다.)
  it('29. 본인 기관 나가기 — 소속 비우기 update는 허용, users 문서 삭제는 superAdmin만', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('users').doc('emp_A').set({
        email: 'emp@example.com', name: '직원A', role: 'employee', organizationId: 'org-A', status: 'active',
      });
      await db.collection('users').doc('emp_A2').set({
        email: 'emp2@example.com', name: '직원A2', role: 'employee', organizationId: 'org-A', status: 'active',
      });
      await db.collection('users').doc('admin_A').set({
        email: 'admin@example.com', name: '관리자A', role: 'admin', organizationId: 'org-A',
      });
    });
    const empDb = setupContext('emp_A', { role: 'employee', orgId: 'org-A' }).firestore();
    const emp2Db = setupContext('emp_A2', { role: 'employee', orgId: 'org-A' }).firestore();
    const adminDb = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const superDb = setupContext('super_1', { role: 'superAdmin' }).firestore();
    const leave = { organizationId: null, role: 'employee' };

    // 직원은 본인 문서라도 삭제할 수 없다 — 예전 기관 나가기가 실패하던 경로
    await assertFails(empDb.collection('users').doc('emp_A').delete());

    // 본인 탈퇴 분기에 기대는 우회는 막힌다
    await assertFails(empDb.collection('users').doc('emp_A').update({ organizationId: 'org-B', role: 'employee' })); // 다른 기관으로 옮겨 타기
    await assertFails(empDb.collection('users').doc('emp_A').update({ ...leave, status: 'disabled' })); // 상태 필드 동반 변경
    await assertFails(emp2Db.collection('users').doc('emp_A').update(leave)); // 동료의 소속 비우기
    await assertFails(empDb.collection('users').doc('emp_A').update({ ...leave, lastEditedByUid: 'emp_A2' })); // 행위자 위조

    // 정상 경로: 본인이 소속을 비운다 (clearUserOrganization과 같은 payload)
    await assertSucceeds(empDb.collection('users').doc('emp_A').update({ ...leave, lastEditedByUid: 'emp_A' }));

    // 관리자도 같은 분기로 나갈 수 있다 — role은 employee로만 내려간다
    await assertFails(adminDb.collection('users').doc('admin_A').update({ organizationId: null, role: 'admin' }));
    await assertSucceeds(adminDb.collection('users').doc('admin_A').update({ ...leave, lastEditedByUid: 'admin_A' }));

    // 대조군: superAdmin의 멤버 제거(문서 삭제)는 허용된다
    await assertSucceeds(superDb.collection('users').doc('emp_A2').delete());
  });
  it('30. 운행일지 핵심 필드 타입 — 숫자·시각 자리에 문자열을 넣지 못한다 (옛 기록 수정 길은 열어 둔다)', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('driveLogs').doc('typed_A').set({
        organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'user_A', createdByUid: 'user_A',
        startKm: 100, endKm: 150, distance: 50, timestamp: daysAgo(2),
      });
      // 형식이 어긋난 옛 기록 — 시각·거리가 문자열로 남아 있다
      await db.collection('driveLogs').doc('legacy_string_km').set({
        organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'user_A', createdByUid: 'user_A',
        startKm: 100, endKm: 150, distance: '50', timestamp: '2026-10-01', destination: '시청',
      });
    });
    const memberA = setupContext('user_A', { role: 'member', orgId: 'org-A' }).firestore();
    const base = { organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'user_A', createdByUid: 'user_A' };

    // 화면이 보내는 모양 — km 숫자, 시각 Date
    await assertSucceeds(memberA.collection('driveLogs').doc('ok_new').set({
      ...base, startKm: 150, endKm: 180, distance: 30, timestamp: daysAgo(1),
    }));

    // km·거리 자리에 문자열 → 차단
    await assertFails(memberA.collection('driveLogs').doc('bad_km').set({ ...base, startKm: 200, endKm: '250' }));
    await assertFails(memberA.collection('driveLogs').doc('bad_dist').set({ ...base, startKm: 200, endKm: 250, distance: '50' }));
    // 시각 자리에 문자열 → 차단
    await assertFails(memberA.collection('driveLogs').doc('bad_ts').set({ ...base, startKm: 200, endKm: 250, timestamp: '2026-11-02' }));
    // 식별자 자리에 문자열이 아닌 값 → 차단
    await assertFails(memberA.collection('driveLogs').doc('bad_vid').set({ ...base, vehicleId: 123, startKm: 1, endKm: 2 }));

    // 수정: 바꾸는 km가 문자열이면 차단, 숫자면 허용
    await assertFails(memberA.collection('driveLogs').doc('typed_A').update({ endKm: '160' }));
    await assertSucceeds(memberA.collection('driveLogs').doc('typed_A').update({ endKm: 160, distance: 60 }));
    await assertFails(memberA.collection('driveLogs').doc('typed_A').update({ timestamp: 'yesterday' }));

    // 옛 기록의 다른 필드(목적지)를 고치는 길은 열어 둔다 — 남아 있는 문자열 시각·거리는 검사하지 않는다
    await assertSucceeds(memberA.collection('driveLogs').doc('legacy_string_km').update({ destination: '구청' }));
  });
  it('31. 운행일지 수정 잠금 — 운행일로부터 61일이 지나면 직원·관리자 모두 쓰기·고치기·지우기 불가, 운영자만 예외', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      const owned = { organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'emp_A', createdByUid: 'emp_A', startKm: 100, endKm: 150 };
      await db.collection('driveLogs').doc('old_log').set({ ...owned, timestamp: daysAgo(62), purpose: '가정방문' });
      await db.collection('driveLogs').doc('old_log2').set({ ...owned, timestamp: daysAgo(62), purpose: '가정방문' });
      await db.collection('driveLogs').doc('recent_log').set({ ...owned, timestamp: daysAgo(59), purpose: '가정방문' });
      // 운행일을 알 수 없는 옛 기록(시각이 문자열·없음)은 잠그지 않는다
      await db.collection('driveLogs').doc('no_ts_log').set({ ...owned, purpose: '가정방문' });
    });
    const emp = setupContext('emp_A', { role: 'employee', orgId: 'org-A' }).firestore();
    const admin = setupContext('admin_A', { role: 'admin', orgId: 'org-A' }).firestore();
    const superAdmin = setupContext('super_1', { role: 'superAdmin' }).firestore();
    const base = { organizationId: 'org-A', vehicleId: 'v_A', driverUid: 'emp_A', createdByUid: 'emp_A', startKm: 1, endKm: 2 };

    // 잠긴 기록: 작성자도, 기관 관리자도 고칠 수 없다
    await assertFails(emp.collection('driveLogs').doc('old_log').update({ purpose: '변경' }));
    await assertFails(admin.collection('driveLogs').doc('old_log').update({ purpose: '변경', lastEditedByUid: 'admin_A' }));
    // 잠긴 기록: 기관 관리자도 지울 수 없다
    await assertFails(admin.collection('driveLogs').doc('old_log').delete());
    // 운영자는 고치고 지울 수 있다
    await assertSucceeds(superAdmin.collection('driveLogs').doc('old_log').update({ purpose: '운영자 정정' }));
    await assertSucceeds(superAdmin.collection('driveLogs').doc('old_log2').delete());

    // 기한 안의 기록은 그대로 고칠 수 있다(경계: 59일 전)
    await assertSucceeds(emp.collection('driveLogs').doc('recent_log').update({ purpose: '변경' }));
    // 열린 기록을 잠긴 날짜로 옮겨 사실상 지난 기록을 바꾸는 길도 막는다
    await assertFails(emp.collection('driveLogs').doc('recent_log').update({ timestamp: daysAgo(70) }));
    // 운행일을 알 수 없는 옛 기록은 잠그지 않는다
    await assertSucceeds(emp.collection('driveLogs').doc('no_ts_log').update({ purpose: '변경' }));

    // 잠긴 날짜로 새로 쓰기(사후 끼워 넣기) 차단 — 화면이 허용하는 60일 전 날짜는 통과한다
    await assertFails(emp.collection('driveLogs').doc('backdated').set({ ...base, timestamp: daysAgo(62) }));
    await assertSucceeds(emp.collection('driveLogs').doc('edge_ok').set({ ...base, timestamp: daysAgo(60) }));
    await assertSucceeds(admin.collection('driveLogs').doc('recent_log').delete());
  });
});

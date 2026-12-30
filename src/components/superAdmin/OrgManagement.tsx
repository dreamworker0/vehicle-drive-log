/**
 * OrgManagement — 기관 관리 페이지
 * 활성 기관 카드: OrgCard, 삭제된 기관 카드: DeletedOrgCard 서브 컴포넌트 사용
 * 멤버 데이터는 기관 카드를 펼칠 때 레이지 로딩
 *
 * 기관 목록이 오면 바로 그린다. 기관마다 조회가 1번씩 나가는 것(직원 수·신청자 연락처)은 목록을
 * 막지 않는다 — 직원 수는 뒤이어 채우고, 연락처는 카드를 펼치거나 검색할 때만 읽는다.
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { getApprovedOrganizations, attachApplicantContacts, deleteOrganization, getDeletedOrganizations, restoreOrganization, permanentDeleteOrganization, getOrganizationMembers, updateUser, leaveOrganization, updateOrganization, getOrgMemberCounts } from '../../lib/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { captureError } from '../../lib/sentry';
import { useToast } from '../../hooks/useToast';
import { useConfirm } from '../../hooks/useConfirm';
import OrgCard from './OrgCard';
import type { OrgEdit } from './orgCard/OrgEditForm';
import DeletedOrgCard from './DeletedOrgCard';
import SponsorOrgList from './SponsorOrgList';
import type { Organization } from '../../types';
import { WITHDRAW_REASON_LABELS } from '../../types/organization';
import type { WithdrawReason } from '../../types/organization';
import type { User, UserRole } from '../../types/user';
import { toDateOrNull } from '../../lib/dateUtils';
import { VEHICLE_SPONSORS, getSelectedSponsor } from '../../lib/vehicleSponsors';
import { fetchOrgMemberActivity, type MemberLastActiveMap } from '../../lib/orgMemberActivity';

type ApplicantContact = Pick<Organization, 'applicantName' | 'applicantEmail' | 'applicantPhone'>;

export default function OrgManagement() {
    const [rawOrganizations, setOrganizations] = useState<Organization[]>([]);
    // 신청자 연락처 — 운영자 전용 하위 문서(보안 점검 11번)에서 필요한 기관만 읽어 붙인다
    const [contactMap, setContactMap] = useState<Record<string, ApplicantContact>>({});
    const [loadingContacts, setLoadingContacts] = useState(false);
    const requestedContactsRef = useRef(new Set<string>());
    const [searchUsed, setSearchUsed] = useState(false);
    const [deletedOrgs, setDeletedOrgs] = useState<Organization[]>([]);
    const [loading, setLoading] = useState(true);
    const [membersMap, setMembersMap] = useState<Record<string, User[]>>({});
    // null = 아직 세는 중(또는 세지 못함). 그동안은 활성·미활성을 가를 수 없어 모두 활성 탭에 보인다
    const [memberCountMap, setMemberCountMap] = useState<Record<string, number> | null>(null);
    const [loadingMembers, setLoadingMembers] = useState<Record<string, boolean>>({});
    // 멤버별 마지막 접속 (Auth 기록) — 멤버 목록과 따로 불러와 표가 기다리지 않게 한다
    const [activityMap, setActivityMap] = useState<Record<string, MemberLastActiveMap | 'error'>>({});
    const [expandedOrg, setExpandedOrg] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [changingRole, setChangingRole] = useState<string | null>(null);
    const [activeTab, setActiveTab] = useState<'active' | 'inactive' | 'sponsor' | 'deleted'>('active');
    const [deletingOrgId, setDeletingOrgId] = useState<string | null>(null);
    const { showToast } = useToast();
    const { confirm } = useConfirm();

    const organizations = useMemo(
        () => rawOrganizations.map(org => contactMap[org.id] ? { ...org, ...contactMap[org.id] } : org),
        [rawOrganizations, contactMap],
    );

    /** 아직 읽지 않은 기관의 신청자 연락처만 읽는다 */
    const loadContacts = useCallback(async (orgs: Organization[]) => {
        const targets = orgs.filter(org => !requestedContactsRef.current.has(org.id));
        if (targets.length === 0) return;
        targets.forEach(org => requestedContactsRef.current.add(org.id));
        // attachApplicantContacts는 기관별 실패를 안에서 보고하고 삼킨다 — 던지지 않는다
        const loaded = await attachApplicantContacts(targets);
        setContactMap(prev => {
            const next = { ...prev };
            for (const { id, applicantName, applicantEmail, applicantPhone } of loaded) {
                next[id] = { applicantName, applicantEmail, applicantPhone };
            }
            return next;
        });
    }, []);

    // 검색은 신청자 이름·이메일·전화번호도 찾으므로, 검색 칸을 쓰기 시작하면 전체 연락처를 읽는다
    useEffect(() => {
        if (!searchUsed) return;
        setLoadingContacts(true);
        void loadContacts(rawOrganizations).finally(() => setLoadingContacts(false));
    }, [searchUsed, rawOrganizations, loadContacts]);

    const fetchOrganizations = useCallback(async () => {
        setLoading(true);
        let retryCount = 0;
        while (retryCount <= 2) {
            try {
                const [orgs, deleted] = await Promise.all([
                    getApprovedOrganizations(),
                    getDeletedOrganizations().catch((err: unknown) => {
                        console.warn('삭제된 기관 목록 로드 실패 (인덱스 빌드 중일 수 있음):', err);
                        return [];
                    })
                ]);

                setOrganizations(orgs as Organization[]);
                setDeletedOrgs(deleted as Organization[]);
                // 직원 수는 기다리지 않는다 — 목록을 먼저 보이고 뒤이어 채운다
                getOrgMemberCounts((orgs as Organization[]).map(o => o.id))
                    .then(setMemberCountMap)
                    .catch((err: unknown) => console.warn('멤버 수 조회 실패:', err));
                break; // 성공 시 루프 탈출
            } catch (err) {
                // 일시적 연결 실패 시 자동 재시도 (최대 2회, 지수 백오프)
                const isTransient = err instanceof Error && (
                    err.message.includes('Connection failed') ||
                    err.message.includes('unavailable') ||
                    err.message.includes('internal')
                );
                if (isTransient && retryCount < 2) {
                    const delay = 1000 * Math.pow(2, retryCount); // 1s, 2s
                    console.warn(`[OrgManagement] 일시적 연결 실패, ${delay}ms 후 재시도 (${retryCount + 1}/2)`);
                    await new Promise(r => setTimeout(r, delay));
                    retryCount++;
                    continue;
                }
                console.error('기관 목록 로드 실패:', err);
                showToast('기관 목록을 불러오는 데 실패했습니다. 잠시 후 다시 시도해주세요.', 'error');
                break;
            } finally {
                setLoading(false);
            }
        }
    }, [showToast]);

    // 특정 기관의 멤버를 레이지 로드
    const loadMembers = useCallback(async (orgId: string) => {
        if (membersMap[orgId] || loadingMembers[orgId]) return;
        setLoadingMembers(prev => ({ ...prev, [orgId]: true }));
        fetchOrgMemberActivity(orgId)
            .then(map => setActivityMap(prev => ({ ...prev, [orgId]: map })))
            .catch(err => {
                captureError(err, { context: 'OrgManagement.loadMemberActivity', orgId });
                setActivityMap(prev => ({ ...prev, [orgId]: 'error' }));
            });
        try {
            const members = await getOrganizationMembers(orgId);
            setMembersMap(prev => ({ ...prev, [orgId]: members as User[] }));
        } catch (err) {
            captureError(err, { context: 'OrgManagement.loadMembers', orgId });
        } finally {
            setLoadingMembers(prev => ({ ...prev, [orgId]: false }));
        }
    }, [membersMap, loadingMembers]);

    useEffect(() => {
        fetchOrganizations();
    }, [fetchOrganizations]);

    // 기관 카드 토글 시 멤버 레이지 로드
    const toggleExpand = useCallback((orgId: string) => {
        setExpandedOrg(prev => {
            const next = prev === orgId ? null : orgId;
            if (next && !membersMap[orgId]) {
                loadMembers(orgId);
            }
            return next;
        });
        void loadContacts(rawOrganizations.filter(o => o.id === orgId));
    }, [membersMap, loadMembers, loadContacts, rawOrganizations]);

    const handleDelete = useCallback(async (org: Organization) => {
        if (!await confirm({ message: `${org.name} 기관을 삭제하시겠습니까?\n\n• 30일 내 복구 가능합니다.\n• 소속 직원은 기능 접근이 차단됩니다.`, confirmColor: 'danger' })) return;
        try {
            await deleteOrganization(org.id);
            showToast('기관이 삭제되었습니다. 30일 내 복구 가능합니다.', 'success');
            await fetchOrganizations();
        } catch (err) {
            console.error('삭제 실패:', err);
            showToast('삭제에 실패했습니다.', 'error');
        }
    }, [confirm, showToast, fetchOrganizations]);

    const handleRestore = async (org: Organization) => {
        if (!await confirm({ message: `${org.name} 기관을 복구하시겠습니까?` })) return;
        try {
            await restoreOrganization(org.id);
            showToast('기관이 복구되었습니다.', 'success');
            await fetchOrganizations();
        } catch (err) {
            console.error('복구 실패:', err);
            showToast('복구에 실패했습니다.', 'error');
        }
    };

    const handlePermanentDelete = async (org: Organization) => {
        if (!await confirm({ title: '⚠️ 영구 삭제', message: `${org.name} 기관을 영구 삭제하시겠습니까?\n\n이 작업은 되돌릴 수 없습니다.\n운행일지·예약·차량·주유·정비 기록과 소속 사용자 등 이 기관의 데이터가 모두 삭제됩니다.\n(접속기록은 법정 보관 기간 1년 동안 남습니다)`, confirmText: '영구 삭제', confirmColor: 'danger' })) return;
        if (!await confirm({ message: '정말로 영구 삭제를 진행하시겠습니까? 마지막 확인입니다.', confirmText: '확인', confirmColor: 'danger' })) return;
        setDeletingOrgId(org.id);
        try {
            await permanentDeleteOrganization(org.id);
            showToast('기관이 영구 삭제되었습니다.', 'success');
            await fetchOrganizations();
        } catch (err) {
            console.error('영구 삭제 실패:', err);
            // 서버가 기관 문서를 마지막에 지우므로, 다시 누르면 남은 데이터부터 이어서 지운다.
            showToast('영구 삭제를 끝내지 못했습니다. 다시 누르면 남은 데이터부터 이어서 삭제합니다.', 'error');
        } finally {
            setDeletingOrgId(null);
        }
    };

    const handleRoleChange = useCallback(async (member: User, orgId: string, newRole: UserRole) => {
        if (member.role === newRole) return;
        const roleLabel = newRole === 'admin' ? '기관관리자' : '직원';
        if (!await confirm({ message: `${member.name || member.email}의 역할을 "${roleLabel}"(으)로 변경하시겠습니까?` })) return;

        setChangingRole(member.id);
        try {
            await updateUser(member.id, { role: newRole });
            setMembersMap(prev => ({
                ...prev,
                [orgId]: prev[orgId].map((m) =>
                    m.id === member.id ? { ...m, role: newRole } : m
                )
            }));
        } catch (err) {
            console.error('역할 변경 실패:', err);
            showToast('역할 변경에 실패했습니다.', 'error');
        } finally {
            setChangingRole(null);
        }
    }, [confirm, showToast]);

    const handleRemoveMember = useCallback(async (member: User, orgId: string) => {
        if (!await confirm({ message: `${member.name || member.email || '이 사용자'}를 기관에서 제거하시겠습니까?\n\n제거된 사용자는 초대 코드를 통해 다시 가입할 수 있습니다.`, confirmColor: 'danger' })) return;
        try {
            await leaveOrganization(member.id);
            setMembersMap(prev => ({
                ...prev,
                [orgId]: prev[orgId].filter((m) => m.id !== member.id)
            }));
            showToast('직원이 제거되었습니다.', 'success');
        } catch (err) {
            console.error('직원 제거 실패:', err);
            showToast('직원 제거에 실패했습니다.', 'error');
        }
    }, [confirm, showToast]);

    const handleEditOrg = useCallback(async (orgId: string, updates: OrgEdit) => {
        const org = organizations.find(o => o.id === orgId);
        const sponsor = VEHICLE_SPONSORS.find(s => s.id === updates.actsAsSponsorId);
        // 다른 기관의 정보를 보는 자격을 주는 일이라 한 번 더 묻는다. 취소하면 편집 폼을 그대로 둔다
        if (sponsor && org?.actsAsSponsorId !== sponsor.id && !await confirm({
            message: `${updates.name}을(를) 차량 지원 단체 '${sponsor.name}'(으)로 지정하시겠습니까?\n\n이 기관의 관리자와 직원이 '${sponsor.name}'을(를) 고른 기관들의 이름과 지원 차량을 볼 수 있게 됩니다.`,
        })) throw new Error('cancelled');
        try {
            await updateOrganization(orgId, { ...updates });
            setOrganizations(prev => prev.map(o =>
                o.id === orgId ? { ...o, ...updates } : o
            ));
            showToast('기관 정보가 수정되었습니다.', 'success');
        } catch (err) {
            console.error('기관 정보 수정 실패:', err);
            showToast('기관 정보 수정에 실패했습니다.', 'error');
            throw err;
        }
    }, [showToast, confirm, organizations]);

    const handleRestoreUser = useCallback(async (email: string, orgId: string, name: string) => {
        if (!await confirm({ message: `${email} 계정을 복원하시겠습니까?\n\n• Auth 계정이 다시 활성화됩니다.\n• 이 기관의 직원으로 복원됩니다.` })) return;
        try {
            const restoreUser = httpsCallable(getFunctions(undefined, 'asia-northeast3'), 'restoreUser');
            const result = await restoreUser({ email, organizationId: orgId, name: name || undefined });
            const data = result.data as { uid: string; name?: string; email?: string };
            // 멤버 목록에 추가
            setMembersMap(prev => ({
                ...prev,
                [orgId]: [...(prev[orgId] || []), {
                    id: data.uid,
                    name: data.name || name || '',
                    email: data.email || email,
                    role: 'employee',
                    organizationId: orgId,
                }]
            }));
            showToast(`${data.name || email} 계정이 복원되었습니다.`, 'success');
        } catch (err: unknown) {
            console.error('계정 복원 실패:', err);
            const msg = (err as Error)?.message || '계정 복원에 실패했습니다.';
            showToast(msg, 'error');
            throw err;
        }
    }, [confirm, showToast]);

    // 삭제된 기관 중 자발적 탈퇴(deletedBy==='admin') 집계 + 사유 분포
    const withdrawalStats = useMemo(() => {
        const voluntary = deletedOrgs.filter(o => o.deletedBy === 'admin');
        const byAdmin = deletedOrgs.length - voluntary.length; // superAdmin 정리 + legacy
        const reasonCounts = voluntary.reduce<Record<string, number>>((acc, o) => {
            const key = o.withdrawReason || 'other';
            acc[key] = (acc[key] || 0) + 1;
            return acc;
        }, {});
        return { voluntaryCount: voluntary.length, byAdminCount: byAdmin, reasonCounts };
    }, [deletedOrgs]);

    if (loading) {
        return (
            <div className="flex items-center justify-center py-20">
                <div className="w-8 h-8 spinner" />
            </div>
        );
    }

    // 직원 1명 이상 = 활성 기관, 0명 = 미활성 기관 (페이지 로드 시 일괄 조회한 memberCountMap 기반)
    // 활성 기관은 생성일(createdAt) 최신순 정렬
    const activeOrgs = organizations
        .filter(org => !memberCountMap || memberCountMap[org.id] > 0)
        .sort((a, b) => {
            const aTime = toDateOrNull(a.createdAt)?.getTime() ?? 0;
            const bTime = toDateOrNull(b.createdAt)?.getTime() ?? 0;
            return bTime - aTime; // 최신순
        });
    const inactiveOrgs = organizations.filter(org => memberCountMap && !memberCountMap[org.id]);
    const countLabel = (count: number) => memberCountMap ? count : '…';

    // 검색 기준 목록 결정
    const baseOrgs = activeTab === 'active' ? activeOrgs : activeTab === 'inactive' ? inactiveOrgs : organizations;

    // 검색 필터
    const filteredOrgs = baseOrgs.filter(org => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return (
            org.name?.toLowerCase().includes(q) ||
            org.uniqueNumber?.toLowerCase().includes(q) ||
            org.address?.toLowerCase().includes(q) ||
            org.applicantName?.toLowerCase().includes(q) ||
            org.applicantEmail?.toLowerCase().includes(q) ||
            org.applicantPhone?.includes(q) ||
            org.inviteCode?.toLowerCase().includes(q)
        );
    });

    return (
        <div className="max-w-4xl mx-auto animate-fade-in">
            <div className="mb-6">
                <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-100">기관 관리</h1>
                <p className="text-sm text-surface-500 dark:text-surface-400 mt-1">승인된 기관 목록을 관리하세요</p>
            </div>

            {/* 탭 */}
            <div className="flex gap-1 mb-4 bg-surface-100 dark:bg-surface-800 rounded-xl p-1">
                <button
                    onClick={() => setActiveTab('active')}
                    className={`flex-1 py-2 px-1 sm:px-4 min-h-[48px] break-keep rounded-lg text-sm font-medium transition-all
                        ${activeTab === 'active' ? 'bg-white dark:bg-surface-700 text-surface-900 dark:text-surface-100 shadow-sm' : 'text-surface-600 dark:text-surface-400 hover:text-surface-700 dark:text-surface-300'}`}
                >
                    활성 기관 ({countLabel(activeOrgs.length)})
                </button>
                <button
                    onClick={() => setActiveTab('inactive')}
                    className={`flex-1 py-2 px-1 sm:px-4 min-h-[48px] break-keep rounded-lg text-sm font-medium transition-all
                        ${activeTab === 'inactive' ? 'bg-white dark:bg-surface-700 text-amber-600 dark:text-amber-400 shadow-sm' : 'text-surface-600 dark:text-surface-400 hover:text-surface-700 dark:text-surface-300'}`}
                >
                    미활성 기관 ({countLabel(inactiveOrgs.length)})
                </button>
                <button
                    onClick={() => setActiveTab('sponsor')}
                    className={`flex-1 py-2 px-1 sm:px-4 min-h-[48px] break-keep rounded-lg text-sm font-medium transition-all
                        ${activeTab === 'sponsor' ? 'bg-white dark:bg-surface-700 text-surface-900 dark:text-surface-100 shadow-sm' : 'text-surface-600 dark:text-surface-400 hover:text-surface-700 dark:text-surface-300'}`}
                >
                    지원 단체 ({organizations.filter(org => getSelectedSponsor(org)).length})
                </button>
                <button
                    onClick={() => setActiveTab('deleted')}
                    className={`flex-1 py-2 px-1 sm:px-4 min-h-[48px] break-keep rounded-lg text-sm font-medium transition-all
                        ${activeTab === 'deleted' ? 'bg-white dark:bg-surface-700 text-red-600 dark:text-red-400 shadow-sm' : 'text-surface-600 dark:text-surface-400 hover:text-surface-700 dark:text-surface-300'}`}
                >
                    삭제된 기관 ({deletedOrgs.length})
                </button>
            </div>

            {/* 검색 */}
            {(activeTab === 'active' || activeTab === 'inactive') && baseOrgs.length > 0 && (
                <div className="mb-4">
                    <div className="relative">
                        <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-surface-400 dark:text-surface-500" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
                        </svg>
                        <input
                            type="text"
                            value={searchQuery}
                            onFocus={() => setSearchUsed(true)}
                            onChange={e => { setSearchUsed(true); setSearchQuery(e.target.value); }}
                            className="input pl-10"
                            placeholder="기관명, 고유번호, 주소, 신청자 검색"
                        />
                    </div>
                </div>
            )}

            {/* 활성/미활성 기관 탭 */}
            {(activeTab === 'active' || activeTab === 'inactive') && (
                baseOrgs.length === 0 ? (
                    <div className="glass-card p-12 text-center">
                        {activeTab === 'inactive' && !memberCountMap ? (
                            <p className="text-surface-500 dark:text-surface-400 font-medium">직원 수를 세는 중입니다…</p>
                        ) : activeTab === 'inactive' ? (
                            <>
                                <div className="text-4xl mb-3">🎉</div>
                                <p className="text-surface-500 dark:text-surface-400 text-lg font-medium">모든 기관에 직원이 등록되어 있습니다</p>
                            </>
                        ) : (
                            <>
                                <svg className="w-16 h-16 mx-auto text-surface-200 dark:text-surface-600 mb-4" fill="none" viewBox="0 0 24 24" strokeWidth={1} stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 21h19.5M3.75 3v18m16.5-18v18M5.25 3h13.5M5.25 21h13.5" />
                                </svg>
                                <p className="text-surface-500 dark:text-surface-400 text-lg font-medium">등록된 기관이 없습니다</p>
                            </>
                        )}
                    </div>
                ) : filteredOrgs.length === 0 ? (
                    <div className="glass-card p-12 text-center">
                        <div className="text-4xl mb-3">🔍</div>
                        <p className="text-surface-500 dark:text-surface-400 font-medium">
                            {loadingContacts ? '신청자 정보까지 찾는 중입니다…' : '검색 결과가 없습니다'}
                        </p>
                    </div>
                ) : (
                    <div className="grid gap-2">
                        {filteredOrgs.map((org) => (
                            <OrgCard
                                key={org.id}
                                org={org}
                                members={membersMap[org.id] || []}
                                memberCount={memberCountMap ? memberCountMap[org.id] || 0 : undefined}
                                isExpanded={expandedOrg === org.id}
                                changingRole={changingRole}
                                loadingMembers={loadingMembers[org.id] || false}
                                lastActive={activityMap[org.id]}
                                onToggle={toggleExpand}
                                onDelete={handleDelete}
                                onEditOrg={handleEditOrg}
                                onRoleChange={handleRoleChange}
                                onRemoveMember={handleRemoveMember}
                                onRestoreUser={handleRestoreUser}
                            />
                        ))}
                    </div>
                )
            )}

            {/* 지원 단체 탭 — 차량을 지원한 단체별 기관·차량 */}
            {activeTab === 'sponsor' && <SponsorOrgList organizations={organizations} />}

            {/* 삭제된 기관 탭 */}
            {activeTab === 'deleted' && (
                deletedOrgs.length === 0 ? (
                    <div className="glass-card p-12 text-center">
                        <div className="text-4xl mb-3">✨</div>
                        <p className="text-surface-500 dark:text-surface-400 font-medium">삭제된 기관이 없습니다</p>
                    </div>
                ) : (
                    <div className="grid gap-2">
                        {/* 이탈 통계 요약 */}
                        <div className="glass-card p-4 mb-2">
                            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                                <div>
                                    <span className="text-xs text-surface-500 dark:text-surface-400">자발적 탈퇴</span>
                                    <p className="text-xl font-bold text-amber-600 dark:text-amber-400">{withdrawalStats.voluntaryCount}<span className="text-sm font-normal text-surface-500 dark:text-surface-400 ml-1">건</span></p>
                                </div>
                                <div>
                                    <span className="text-xs text-surface-500 dark:text-surface-400">운영자 정리</span>
                                    <p className="text-xl font-bold text-surface-600 dark:text-surface-300">{withdrawalStats.byAdminCount}<span className="text-sm font-normal text-surface-500 dark:text-surface-400 ml-1">건</span></p>
                                </div>
                            </div>
                            {withdrawalStats.voluntaryCount > 0 && (
                                <div className="flex flex-wrap gap-2 mt-3 pt-3 border-t border-surface-100 dark:border-surface-700">
                                    {(Object.keys(withdrawalStats.reasonCounts) as WithdrawReason[]).map((reason) => (
                                        <span key={reason} className="px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400">
                                            {WITHDRAW_REASON_LABELS[reason] ?? reason} {withdrawalStats.reasonCounts[reason]}
                                        </span>
                                    ))}
                                </div>
                            )}
                        </div>
                        {deletedOrgs.map((org) => (
                            <DeletedOrgCard
                                key={org.id}
                                org={org}
                                isDeleting={deletingOrgId === org.id}
                                onRestore={handleRestore}
                                onPermanentDelete={handlePermanentDelete}
                            />
                        ))}
                    </div>
                )
            )}
        </div>
    );
}

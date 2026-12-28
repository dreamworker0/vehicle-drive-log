/**
 * useVehicleSponsor — 설정의 '차량 지원 단체' 카드 상태와 저장
 */
import { useCallback, useEffect, useState } from 'react';
import { getVehicles, updateOrganization } from '../lib/firestore';
import { getSelectedSponsor } from '../lib/vehicleSponsors';
import { captureError } from '../lib/sentry';
import { useToast } from './useToast';
import type { Organization } from '../types/organization';
import type { Vehicle } from '../types/vehicle';

export function useVehicleSponsor(orgId: string, org: Organization | null) {
    const { showToast } = useToast();
    const [saved, setSaved] = useState(() => {
        const selected = getSelectedSponsor(org);
        return { sponsorId: selected?.id ?? '', vehicleIds: selected?.vehicleIds ?? [] };
    });
    const [sponsorId, setSponsorId] = useState(saved.sponsorId);
    const [vehicleIds, setVehicleIds] = useState<string[]>(saved.vehicleIds);
    const [vehicles, setVehicles] = useState<Vehicle[] | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [saving, setSaving] = useState(false);

    // 차량은 단체를 고른 기관만 필요하다 — 고르지 않은 기관의 설정 화면에서는 읽지 않는다
    const needsVehicles = sponsorId !== '';
    const loadVehicles = useCallback(async () => {
        setLoadFailed(false);
        try {
            setVehicles(await getVehicles(orgId));
        } catch (err) {
            captureError(err, { context: 'useVehicleSponsor.loadVehicles', orgId });
            setLoadFailed(true);
        }
    }, [orgId]);

    useEffect(() => {
        if (needsVehicles) void loadVehicles();
    }, [needsVehicles, loadVehicles]);

    // 폐차한 차량은 새로 고를 수 없지만, 이미 고른 차량이면 해제할 수 있게 남긴다
    const choices = (vehicles ?? []).filter(v => !v.retired?.isRetired || vehicleIds.includes(v.id));

    const toggleVehicle = (id: string) => {
        setVehicleIds(prev => prev.includes(id) ? prev.filter(v => v !== id) : [...prev, id]);
    };

    const dirty = sponsorId !== saved.sponsorId
        || (sponsorId !== '' && [...vehicleIds].sort().join() !== [...saved.vehicleIds].sort().join());

    const save = async () => {
        // 삭제된 차량의 id는 저장할 때 걷어 낸다
        const nextIds = sponsorId ? vehicleIds.filter(id => vehicles?.some(v => v.id === id)) : [];
        setSaving(true);
        try {
            await updateOrganization(orgId, {
                vehicleSponsors: sponsorId ? [{ id: sponsorId, vehicleIds: nextIds }] : [],
            });
            setSaved({ sponsorId, vehicleIds: nextIds });
            setVehicleIds(nextIds);
            showToast('차량 지원 단체를 저장했습니다.', 'success');
        } catch {
            // 오류 보고는 updateOrganization이 한다
            showToast('차량 지원 단체를 저장하지 못했습니다. 다시 시도해주세요.', 'error');
        } finally {
            setSaving(false);
        }
    };

    return {
        sponsorId, setSponsorId, vehicleIds, toggleVehicle, choices,
        loadingVehicles: needsVehicles && vehicles === null && !loadFailed,
        loadFailed, loadVehicles, dirty, saving, save,
    };
}

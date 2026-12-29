/**
 * OrgEditForm — 기관명·주소·차량 지원 단체 지정 인라인 편집 폼
 */
import { memo, useId, useState } from 'react';
import { VEHICLE_SPONSORS } from '../../../lib/vehicleSponsors';

/** 운영자가 기관 카드에서 고치는 값 */
export interface OrgEdit {
    name: string;
    address: string;
    /** 이 기관이 차량 지원 단체 자신이면 그 단체 id, 아니면 빈 값 */
    actsAsSponsorId: string;
}

interface Props {
    orgId: string;
    initialName: string;
    initialAddress: string;
    initialSponsorId: string;
    onSave: (orgId: string, updates: OrgEdit) => Promise<void>;
    onCancel: () => void;
}

export default memo(function OrgEditForm({ orgId, initialName, initialAddress, initialSponsorId, onSave, onCancel }: Props) {
    const [form, setForm] = useState({ name: initialName, address: initialAddress, actsAsSponsorId: initialSponsorId });
    const [saving, setSaving] = useState(false);
    const fieldId = useId();

    const handleSave = async (e: React.MouseEvent) => {
        e.stopPropagation();
        if (!form.name.trim()) return;
        setSaving(true);
        try {
            await onSave(orgId, {
                name: form.name.trim(),
                address: form.address.trim(),
                actsAsSponsorId: form.actsAsSponsorId,
            });
        } catch {
            // 에러는 부모에서 toast 처리
        } finally {
            setSaving(false);
        }
    };

    const handleCancel = (e?: React.MouseEvent) => {
        e?.stopPropagation();
        onCancel();
    };

    return (
        <div role="presentation" className="space-y-3" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
            <div>
                <label htmlFor={`${fieldId}-name`} className="text-xs font-medium text-surface-500 dark:text-surface-400 mb-1 block">기관명 <span className="text-red-500">*</span></label>
                <input
                    id={`${fieldId}-name`}
                    type="text"
                    value={form.name}
                    onChange={e => setForm(prev => ({ ...prev, name: e.target.value }))}
                    className="input text-sm"
                    placeholder="기관명"
                />
            </div>
            <div>
                <label htmlFor={`${fieldId}-address`} className="text-xs font-medium text-surface-500 dark:text-surface-400 mb-1 block">주소</label>
                <input
                    id={`${fieldId}-address`}
                    type="text"
                    value={form.address}
                    onChange={e => setForm(prev => ({ ...prev, address: e.target.value }))}
                    className="input text-sm"
                    placeholder="주소"
                />
            </div>
            <div>
                <label htmlFor={`${fieldId}-sponsor`} className="text-xs font-medium text-surface-500 dark:text-surface-400 mb-1 block">차량 지원 단체 지정</label>
                <select
                    id={`${fieldId}-sponsor`}
                    value={form.actsAsSponsorId}
                    onChange={e => setForm(prev => ({ ...prev, actsAsSponsorId: e.target.value }))}
                    className="input text-sm min-h-[48px]"
                >
                    <option value="">지정 안 함 (보통 기관)</option>
                    {VEHICLE_SPONSORS.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <p className="text-xs text-surface-500 dark:text-surface-400 mt-1 break-keep">
                    지정하면 이 기관의 관리자와 직원이 그 단체를 고른 기관들의 이름과 지원 차량을 볼 수 있습니다.
                </p>
            </div>
            <div className="flex gap-2">
                <button
                    onClick={handleSave}
                    disabled={saving || !form.name.trim()}
                    className="btn-primary btn-sm text-xs min-h-[48px]"
                >
                    {saving ? (<><div className="w-3 h-3 spinner" />저장 중...</>) : '저장'}
                </button>
                <button
                    onClick={handleCancel}
                    disabled={saving}
                    className="btn-ghost btn-sm text-xs min-h-[48px]"
                >
                    취소
                </button>
            </div>
        </div>
    );
});

import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import FeatureToggleSection, { type FeatureToggleValues } from '../../components/admin/settings/FeatureToggleSection';

function baseValues(overrides: Partial<FeatureToggleValues> = {}): FeatureToggleValues {
    return {
        requireReservationApproval: false,
        quickDriveWithApproval: true,
        hipassEnabled: true,
        maintenanceEnabled: true,
        maintenanceEmployeeAccess: true,
        allowedUsersEnabled: true,
        googleCalendarEnabled: true,
        driverSelectionEnabled: true,
        coDriverEnabled: true,
        passengerEnabled: true,
        passengerAllowList: true,
        passengerAllowSearch: true,
        passengerAllowCount: true,
    reservationPassengerEnabled: false,
    refuelFlagEnabled: false,
    externalLoanEnabled: false,
    externalApiEnabled: false,
    time24hEnabled: false,
    purposeRequiredEnabled: false,
        driverAllowList: true,
        driverAllowSearch: true,
        ...overrides,
    };
}

function setup(overrides: Partial<FeatureToggleValues> = {}) {
    const onChange = vi.fn();
    render(<FeatureToggleSection values={baseValues(overrides)} onChange={onChange} />);
    return { onChange };
}

describe('FeatureToggleSection', () => {
    it('예약 관리자 승인 토글이 섹션 안에 표시된다', () => {
        setup();
        expect(screen.getByText('예약 관리자 승인')).toBeInTheDocument();
    });

    it('외부 대여 토글은 차량 예약 묶음에 있고, 켜면 externalLoanEnabled: true로 저장한다', () => {
        const { onChange } = setup({ externalLoanEnabled: false });
        const toggle = screen.getByRole('switch', { name: '외부 대여' });
        expect(toggle).toHaveAttribute('aria-checked', 'false');
        fireEvent.click(toggle);
        expect(onChange).toHaveBeenCalledWith({ externalLoanEnabled: true });
    });

    it('외부 연동(API) 토글은 외부 연동 묶음에 있고, 켜면 externalApiEnabled: true로 저장한다', () => {
        const { onChange } = setup({ externalApiEnabled: false });
        expect(screen.getByText('🔌 외부 연동')).toBeInTheDocument();
        const toggle = screen.getByRole('switch', { name: '외부 연동(API)' });
        expect(toggle).toHaveAttribute('aria-checked', 'false');
        fireEvent.click(toggle);
        expect(onChange).toHaveBeenCalledWith({ externalApiEnabled: true });
    });

    it('운행 목적 꼭 입력 토글은 운행 목적 묶음에 있고, 켜면 purposeRequiredEnabled: true로 저장한다', () => {
        const { onChange } = setup({ purposeRequiredEnabled: false });
        expect(screen.getByText('📝 운행 목적')).toBeInTheDocument();
        const toggle = screen.getByRole('switch', { name: '운행 목적 꼭 입력' });
        expect(toggle).toHaveAttribute('aria-checked', 'false');
        fireEvent.click(toggle);
        expect(onChange).toHaveBeenCalledWith({ purposeRequiredEnabled: true });
    });

    it('24시간제 시각 입력 토글은 시각 입력 묶음에 있고, 켜면 time24hEnabled: true로 저장한다', () => {
        const { onChange } = setup({ time24hEnabled: false });
        expect(screen.getByText('⏰ 시각 입력')).toBeInTheDocument();
        const toggle = screen.getByRole('switch', { name: '24시간제 시각 입력' });
        expect(toggle).toHaveAttribute('aria-checked', 'false');
        fireEvent.click(toggle);
        expect(onChange).toHaveBeenCalledWith({ time24hEnabled: true });
    });

    it('바로 운행 허용 하위 토글은 예약 승인을 켰을 때만 표시', () => {
        setup({ requireReservationApproval: false });
        expect(screen.queryByText('바로 운행은 승인 없이 허용')).not.toBeInTheDocument();
    });

    it('바로 운행 허용을 끄면 quickDriveWithApproval: false로 저장한다', () => {
        const { onChange } = setup({ requireReservationApproval: true, quickDriveWithApproval: true });
        fireEvent.click(screen.getByRole('switch', { name: '바로 운행은 승인 없이 허용' }));
        expect(onChange).toHaveBeenCalledWith({ quickDriveWithApproval: false });
    });

    it('동승자 입력 방식 하위 토글은 동승자 사용 시에만 표시', () => {
        const { onChange } = setup({ passengerEnabled: false });
        expect(screen.queryByText('직원 직접 선택')).not.toBeInTheDocument();
        expect(onChange).not.toHaveBeenCalled();
    });

    it('마지막 남은 동승자 입력 방식은 끌 수 없다(가드)', () => {
        // 목록만 켜진 상태에서 목록을 끄려 하면 onChange가 호출되지 않아야 한다
        const { onChange } = setup({ passengerAllowList: true, passengerAllowSearch: false, passengerAllowCount: false });
        const listSwitch = screen.getByRole('switch', { name: '직원 직접 선택' });
        fireEvent.click(listSwitch);
        expect(onChange).not.toHaveBeenCalledWith(expect.objectContaining({ passengerAllowList: false }));
    });

    it('두 개 이상 켜진 동승자 방식은 끌 수 있다', () => {
        const { onChange } = setup({ passengerAllowList: true, passengerAllowSearch: true, passengerAllowCount: true });
        fireEvent.click(screen.getByRole('switch', { name: '인원 숫자' }));
        expect(onChange).toHaveBeenCalledWith({ passengerAllowCount: false });
    });

    it('운전자 선택 방식은 운전자 지정/공동 운전자가 모두 꺼지면 숨겨진다', () => {
        setup({ driverSelectionEnabled: false, coDriverEnabled: false });
        expect(screen.queryByText('직접 선택(목록)')).not.toBeInTheDocument();
    });
});

describe('하위 설정이 붙는 자리', () => {
    it('[접근 범위]는 바로 위가 수리·정비여야 한다 — 다른 기능의 하위 설정처럼 보이면 안 된다', () => {
        // 이 그룹은 수리·정비에만 걸리는데, 목록 **뒤에** 붙는 구조라 끝에 다른 기능이
        // 오면 그 기능의 하위 설정으로 읽힌다. 실제로 주유·충전 필요 표시를 뒤에 추가한
        // 뒤 그렇게 보였다(사용자 신고, 2026-09-06). 순서만이 이것을 지킨다.
        setup({ maintenanceEnabled: true });

        const caption = screen.getByText(/접근 범위/);
        const labels = Array.from(document.querySelectorAll('label, p, span, h3'))
            .filter(el => el.textContent && ['하이패스', '수리·정비', '주유·충전 필요 표시'].includes(el.textContent.trim()));

        const last = labels[labels.length - 1];
        expect(last?.textContent?.trim()).toBe('수리·정비');
        // 캡션이 대상을 밝히는지도 함께 고정한다 — 순서가 또 바뀌어도 글로는 남는다
        expect(caption.textContent).toContain('수리·정비');
    });

    it('[바로 운행] 하위 설정은 바로 위가 예약 관리자 승인이어야 한다 — 외부 대여에 딸린 것처럼 보이면 안 된다', () => {
        setup({ requireReservationApproval: true });
        const caption = screen.getByText(/바로 운행 · 예약 관리자 승인에 적용/);
        const labels = Array.from(document.querySelectorAll('label, p, span, h3'))
            .filter(el => el.textContent && ['외부 대여', '예약 관리자 승인'].includes(el.textContent.trim()));
        expect(labels[labels.length - 1]?.textContent?.trim()).toBe('예약 관리자 승인');
        expect(caption.textContent).toContain('예약 관리자 승인');
    });

    it('수리·정비를 끄면 접근 범위도 사라진다', () => {
        setup({ maintenanceEnabled: false });
        expect(screen.queryByText(/접근 범위/)).toBeNull();
    });
});

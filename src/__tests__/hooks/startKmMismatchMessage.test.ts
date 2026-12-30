import { describe, it, expect } from 'vitest';
import { buildStartKmMismatchMessage } from '../../hooks/driveLogForm/startKmMismatchMessage';

describe('buildStartKmMismatchMessage', () => {
    it('적은 출발 km가 직전 도착보다 크면 차이와 누락 운행 등록 방법을 알린다', () => {
        const message = buildStartKmMismatchMessage(1030, 1010);
        expect(message).toContain('20 km 차이');
        expect(message).toContain('일지를 쓰지 않은 운행이 있을 수 있습니다');
        expect(message).toContain('우선 1,010 km에 맞춰 저장하셔도 됩니다');
        expect(message).toContain('[누락 운행 입력]');
    });

    it('적은 출발 km가 더 작으면 누락 운행으로 안내하지 않는다', () => {
        const message = buildStartKmMismatchMessage(1000, 1010);
        expect(message).not.toContain('누락 운행');
        expect(message).toContain('입력하신 1,000 km 대신, 직전 기록인 1,010 km에 맞춰');
    });
});

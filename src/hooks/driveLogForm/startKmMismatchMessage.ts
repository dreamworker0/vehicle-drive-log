/**
 * driveLogForm/startKmMismatchMessage.ts
 * 적은 출발 km가 직전 기록의 도착 km와 다를 때 띄우는 확인 창의 문구.
 *
 * 적은 값이 더 **크면** 그 사이에 일지를 쓰지 않은 운행이 있을 가능성이 크다. 예전 문구는 "맞춰
 * 저장하시겠습니까?"만 물어, 왜 다른지도 맞춰도 되는지도 알 수 없었다(2026-12-30 기관 문의).
 * 맞춰 저장해도 되는 근거: 나중에 누락 운행을 넣으면 서버(`alignNextLogStartKm`)가 이 기록의 출발 km를 맞춘다.
 *
 * 적은 값이 더 **작으면** 빠진 운행으로는 설명되지 않으므로(둘 중 하나가 오타) 그 안내를 하지 않는다.
 */
export function buildStartKmMismatchMessage(original: number, suggested: number): string {
    const typed = original.toLocaleString();
    const previous = suggested.toLocaleString();

    if (original > suggested) {
        const gap = (original - suggested).toLocaleString();
        return [
            `직전 운행 기록은 ${previous} km로 끝났는데, 입력하신 출발 km는 ${typed} km입니다. ${gap} km 차이가 납니다.`,
            '그 사이에 일지를 쓰지 않은 운행이 있을 수 있습니다.',
            `우선 ${previous} km에 맞춰 저장하셔도 됩니다. 빠진 운행을 나중에 [내 기록] → [누락 운행 입력]으로 등록하면 이 기록의 출발 km가 자동으로 맞춰집니다.`,
        ].join('\n\n');
    }

    return `직전 운행 기록이 ${previous} km로 끝났습니다.\n\n입력하신 ${typed} km 대신, 직전 기록인 ${previous} km에 맞춰 일치시켜 저장하시겠습니까?`;
}

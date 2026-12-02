import { getFunctions, httpsCallable } from 'firebase/functions';
import app from './firebase';

const functions = getFunctions(app, 'asia-northeast3');

/**
 * 계기판 OCR — 사진에서 누적Km(+배터리%) 추출
 * @param {string} imageBase64 - base64 인코딩된 이미지
 * @param {string} mimeType - 이미지 MIME 타입 (image/jpeg 등)
 * @param {boolean} isElectric - 전기차 여부
 * @param provider - 판독 AI를 직접 정한다(시스템관리자 OCR 시험 전용 — 서버가 다른 역할의 값은 무시한다)
 * @returns {Promise<{km: number|null, battery: number|null, raw: string, provider: 'gemini'|'claude'}>}
 */
export const ocrDashboard = async (imageBase64: string, mimeType: string, isElectric = false, provider?: 'gemini' | 'claude') => {
    const callable = httpsCallable(functions, 'ocrDashboard', { timeout: 60000 });
    const result = await callable({ imageBase64, mimeType, isElectric, ...(provider ? { provider } : {}) });
    return result.data;
};

/**
 * 고유번호증 OCR — 문서 유형 판별 + 정보 추출 + 검증
 * @param {string} storagePath - Storage 파일 경로 (예: organizations/{orgId}/uniqueNumberImage.pdf)
 * @param {string} orgName - 입력한 기관명
 * @returns {Promise<{documentType, uniqueNumber, extractedName, nameMatch, address, aiVerified, rejected, rejectReason}>}
 */
export const ocrDocumentVerify = async (storagePath: string, orgName: string) => {
    const callable = httpsCallable(functions, 'ocrDocument', { timeout: 120000 });
    const result = await callable({ storagePath, orgName });
    return result.data;
};

/**
 * Firestore — 슈퍼관리자 관리 관련 함수
 */
import {
    doc, updateDoc, getDoc,
    collection, query, where, getDocs,
    limit, serverTimestamp, getCountFromServer,
    type DocumentData,
} from 'firebase/firestore';
import { db } from '../firebase';
import { captureError } from '../sentry';
import { actorStamp } from './actorStamp';
import { normalizeAiProviders, type AiProviders } from '../../../shared/aiProviders';

/** 전체 슈퍼관리자 목록 조회 */
export const getSuperAdmins = async () => {
    try {
        const q = query(
            collection(db, 'users'),
            where('role', '==', 'superAdmin')
        );
        const snap = await getDocs(q);
        return snap.docs.map(d => ({ id: d.id, ...d.data() }) as DocumentData & { id: string });
    } catch (error) {
        captureError(error, { context: 'getSuperAdmins' });
        throw error;
    }
};

/** 전체 슈퍼관리자 수 카운트 */
export const getSuperAdminsCount = async () => {
    try {
        const q = query(
            collection(db, 'users'),
            where('role', '==', 'superAdmin')
        );
        const snap = await getCountFromServer(q);
        return snap.data().count;
    } catch (error) {
        captureError(error, { context: 'getSuperAdminsCount' });
        throw error;
    }
};

/** 이메일로 사용자 찾기 */
export const getUserByEmail = async (email: string) => {
    try {
        const q = query(
            collection(db, 'users'),
            where('email', '==', email),
            limit(1)
        );
        const snap = await getDocs(q);
        return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
    } catch (error) {
        captureError(error, { context: 'getUserByEmail', email });
        throw error;
    }
};

/** 슈퍼관리자 추가 (기존 users 문서의 role을 superAdmin으로) */
export const addSuperAdmin = async (email: string) => {
    try {
        const user = await getUserByEmail(email);
        if (!user) throw new Error('해당 이메일로 가입된 사용자가 없습니다. 먼저 앱에 로그인해야 합니다.');
        if ((user as Record<string, unknown>).role === 'superAdmin') throw new Error('이미 슈퍼관리자입니다.');
        await updateDoc(doc(db, 'users', user.id), {
            role: 'superAdmin',
            promotedAt: serverTimestamp(),
            ...actorStamp(),
        });
        return user;
    } catch (error) {
        captureError(error as Error, { context: 'addSuperAdmin', email });
        throw error;
    }
};

/** 슈퍼관리자 제거 */
export const removeSuperAdmin = async (uid: string, currentAdminCount: number) => {
    try {
        if (currentAdminCount <= 1) throw new Error('최소 1명의 슈퍼관리자가 필요합니다.');
        await updateDoc(doc(db, 'users', uid), {
            role: 'employee',
            ...actorStamp(),
        });
    } catch (error) {
        captureError(error as Error, { context: 'removeSuperAdmin', uid });
        throw error;
    }
};

/**
 * AI 공급자 설정 조회 — system/aiSettings (시스템관리자만 읽기, 쓰기는 setAiSettings 콜러블).
 * 문서가 없거나 값이 빠졌으면 기본값(Gemini)으로 채운다.
 */
export const getAiSettings = async (): Promise<{ providers: AiProviders; updatedAt: Date | null }> => {
    try {
        const snap = await getDoc(doc(db, 'system', 'aiSettings'));
        const ts = snap.get('updatedAt') as { toDate?: () => Date } | undefined;
        return { providers: normalizeAiProviders(snap.get('providers')), updatedAt: ts?.toDate?.() ?? null };
    } catch (error) {
        captureError(error, { context: 'getAiSettings' });
        throw error;
    }
};

/**
 * 운행일지 (Drive Logs) 타입
 *
 * 문서 모양의 원본은 `src/schemas/driveLog.ts`다 — 여기서는 파생만 한다.
 */
import type { z } from 'zod';
import type { driveLogSchema } from '../schemas/driveLog';
import type { FirestoreDoc } from './common';

export type DriveLog = z.infer<typeof driveLogSchema> & FirestoreDoc;

/** createDriveLog에 전달할 데이터 */
export type CreateDriveLogData = Omit<DriveLog, 'id' | 'createdAt' | 'editedAt'>;

/** DriveLog 페이지네이션 결과 */
export interface DriveLogPage {
    docs: DriveLog[];
    lastDoc: unknown;  // Firestore DocumentSnapshot
    hasMore: boolean;
}

/** getDriveLogs 필터 옵션 */
export interface DriveLogFilters {
    limit?: number;
    startAfter?: unknown;  // Firestore DocumentSnapshot
}

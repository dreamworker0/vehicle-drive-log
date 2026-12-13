/**
 * base64 이미지의 실제 형식을 파일 앞부분(매직 바이트)으로 알아낸다.
 *
 * 클라이언트가 보내는 mimeType은 믿을 수 없다 — 계기판 OCR에 `image/jpeg`라고 적고 PDF 100쪽을
 * 보내면 AI가 그대로 읽어 한 번에 큰 비용이 들었다(2026-12-13 보안 점검 13번). 화면은 사진을 항상
 * JPEG 또는 WebP로 줄여 보내고(useDriveLogOcr·useFuelLog·OcrTestPage), 브라우저에 따라 WebP를
 * 요청해도 JPEG가 나오는 일이 있어(#656) 선언값 대신 실제 형식을 쓴다.
 */

export type DetectedImageMime = "image/jpeg" | "image/png" | "image/webp";

/** 앞 16바이트만 풀어 본다. 알아볼 수 없으면 null. */
export function detectImageMimeType(base64: string): DetectedImageMime | null {
    if (typeof base64 !== "string" || base64.length < 16) return null;
    let head: Buffer;
    try {
        head = Buffer.from(base64.slice(0, 24), "base64");
    } catch {
        return null;
    }
    if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
    if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        return "image/png";
    }
    if (head.length >= 12 && head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP") {
        return "image/webp";
    }
    return null;
}

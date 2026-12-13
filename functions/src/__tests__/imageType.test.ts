/**
 * imageType.test.ts — base64 이미지의 실제 형식 판별(매직 바이트)
 * 계기판 OCR이 선언한 mimeType 대신 이 판별을 쓴다(2026-12-13 보안 점검 13번).
 */
import { detectImageMimeType } from "../utils/imageType";

const b64 = (bytes: number[] | string) =>
    (typeof bytes === "string" ? Buffer.from(bytes, "binary") : Buffer.from(bytes)).toString("base64");

describe("detectImageMimeType", () => {
    it.each([
        ["JPEG", b64([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]), "image/jpeg"],
        ["PNG", b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]), "image/png"],
        ["WebP", b64("RIFF\x24\x00\x00\x00WEBPVP8 "), "image/webp"],
    ])("%s를 알아본다", (_label, data, expected) => {
        expect(detectImageMimeType(data + "AAAA")).toBe(expected);
    });

    it.each([
        ["PDF", b64("%PDF-1.7 some document body")],
        ["텍스트", b64("hello world, this is text")],
        ["WAVE(RIFF지만 WebP 아님)", b64("RIFF\x24\x00\x00\x00WAVEfmt ")],
        ["너무 짧음", "aGk="],
        ["빈 값", ""],
    ])("%s는 null", (_label, data) => {
        expect(detectImageMimeType(data)).toBeNull();
    });
});

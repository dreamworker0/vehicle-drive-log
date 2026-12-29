/** SEOHead — HTML에 미리 적힌 봇용 태그를 걷어 내 태그가 두 개씩 남지 않게 한다 */
import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import SEOHead from '../../components/common/SEOHead';

afterEach(() => { document.head.innerHTML = ''; });

describe('SEOHead', () => {
    it('정적 태그를 자기 태그로 바꾼다', () => {
        document.head.innerHTML = '<title data-static-title>이용약관 - 차량 운행일지</title>'
            + '<meta data-static-seo name="description" content="옛 설명"><link data-static-seo rel="canonical" href="/old">';
        const { unmount } = render(<SEOHead title="질문" description="새 설명" path="/faq" />);
        const desc = document.querySelectorAll('meta[name="description"]');
        expect(desc).toHaveLength(1);
        expect(desc[0].getAttribute('content')).toBe('새 설명');
        expect(document.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
        expect(document.title).toBe('질문 - 차량 운행일지');
        unmount();
        expect(document.title).toBe('차량 운행일지');
    });
});

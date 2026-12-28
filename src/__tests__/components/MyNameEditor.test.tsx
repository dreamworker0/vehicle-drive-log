import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const { updateUser, showToast } = vi.hoisted(() => ({ updateUser: vi.fn(), showToast: vi.fn() }));
vi.mock('../../lib/firestore', () => ({ updateUser }));
vi.mock('../../hooks/useToast', () => ({ useToast: () => ({ showToast }) }));
vi.mock('../../lib/sentry', () => ({ captureError: vi.fn() }));

import MyNameEditor from '../../components/employee/MyNameEditor';

const open = (name = '별명') => {
    render(<MyNameEditor uid="u1" name={name} email="a@example.com" />);
    fireEvent.click(screen.getByRole('button', { name: '이름 고치기' }));
    return screen.getByLabelText('이름') as HTMLInputElement;
};

beforeEach(() => {
    vi.clearAllMocks();
    updateUser.mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('MyNameEditor — 본인 이름 고치기', () => {
    it('앞뒤 공백을 떼고 이름만 저장한 뒤 입력칸을 닫는다', async () => {
        fireEvent.change(open(), { target: { value: '  홍길동 ' } });
        fireEvent.click(screen.getByRole('button', { name: '저장' }));
        await waitFor(() => expect(screen.queryByLabelText('이름')).toBeNull());
        expect(updateUser).toHaveBeenCalledExactlyOnceWith('u1', { name: '홍길동' });
        expect(showToast).toHaveBeenCalledWith(expect.stringContaining('이름을 바꿨어요'), 'success');
    });

    it('빈 이름은 저장할 수 없다', () => {
        const input = open();
        fireEvent.change(input, { target: { value: '   ' } });
        expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
        fireEvent.submit(input.closest('form')!);
        expect(updateUser).not.toHaveBeenCalled();
    });

    it('바뀐 것이 없으면 저장하지 않고 닫는다', () => {
        open();
        fireEvent.click(screen.getByRole('button', { name: '저장' }));
        expect(updateUser).not.toHaveBeenCalled();
        expect(screen.queryByLabelText('이름')).toBeNull();
    });

    it('취소하면 저장하지 않고 원래 이름을 보인다', () => {
        fireEvent.change(open(), { target: { value: '홍길동' } });
        fireEvent.click(screen.getByRole('button', { name: '취소' }));
        expect(updateUser).not.toHaveBeenCalled();
        expect(screen.getByText('별명')).toBeInTheDocument();
    });

    it('저장에 실패하면 적던 이름을 남겨 둔다', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        updateUser.mockRejectedValue(new Error('permission-denied'));
        fireEvent.change(open(), { target: { value: '홍길동' } });
        fireEvent.click(screen.getByRole('button', { name: '저장' }));
        await waitFor(() => expect(showToast).toHaveBeenCalled());
        expect(screen.getByLabelText('이름')).toHaveValue('홍길동');
        await waitFor(() => expect(screen.getByRole('button', { name: '저장' })).toBeEnabled());
    });

    it('오프라인이면 저장을 시작하지 않고 알린다', () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        fireEvent.change(open(), { target: { value: '홍길동' } });
        fireEvent.click(screen.getByRole('button', { name: '저장' }));
        expect(updateUser).not.toHaveBeenCalled();
        expect(showToast).toHaveBeenCalledWith(expect.stringContaining('인터넷'), 'warning');
    });
});

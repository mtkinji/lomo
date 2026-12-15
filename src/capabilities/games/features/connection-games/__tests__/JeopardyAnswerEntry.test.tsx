import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { JeopardyAnswerEntry } from '../JeopardyAnswerEntry';

type Listener = (event?: unknown) => void;
const mockEvents = new Map<string, Listener>();
const mockRecognizer = {
  supportsOnDeviceRecognition: jest.fn(() => true),
  requestMicrophonePermissionsAsync: jest.fn(async () => ({ granted: true })),
  start: jest.fn(), stop: jest.fn(), abort: jest.fn(),
  addListener: (event: string, cb: Listener) => {
    mockEvents.set(event, cb);
    return { remove: () => mockEvents.delete(event) };
  },
};
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: (name: string) => name === 'ExpoSpeechRecognition' ? mockRecognizer : null,
}));

beforeEach(() => { mockEvents.clear(); jest.clearAllMocks(); });

it('starts recognition on demand and submits only the transcript the player locks in', async () => {
  const answer = jest.fn();
  const ui = render(<JeopardyAnswerEntry player="Maya" onAnswer={answer} />);
  expect(mockRecognizer.start).not.toHaveBeenCalled();
  fireEvent.press(ui.getByText('Speak answer'));
  await waitFor(() => expect(mockRecognizer.start).toHaveBeenCalledWith(expect.objectContaining({ requiresOnDeviceRecognition: true })));
  act(() => mockEvents.get('result')?.({ results: [{ transcript: 'the moon' }] }));
  expect(answer).not.toHaveBeenCalled();
  fireEvent.press(ui.getByText('Done speaking'));
  expect(mockRecognizer.stop).toHaveBeenCalled();
  act(() => {
    mockEvents.get('result')?.({ results: [{ transcript: 'the sun' }] });
    mockEvents.get('end')?.();
  });
  expect(ui.getByText('the sun')).toBeTruthy();
  fireEvent.press(ui.getByText('Lock in answer'));
  expect(answer).toHaveBeenCalledWith('the sun');
  expect(mockEvents.size).toBe(0);
});

it('discards interrupted recognition so it cannot score the next player', async () => {
  const answer = jest.fn();
  const ui = render(<JeopardyAnswerEntry player="Maya" onAnswer={answer} />);
  fireEvent.press(ui.getByText('Speak answer'));
  await waitFor(() => expect(mockRecognizer.start).toHaveBeenCalled());
  ui.unmount();
  expect(mockRecognizer.abort).toHaveBeenCalledTimes(1);
  expect(mockEvents.size).toBe(0);
  expect(answer).not.toHaveBeenCalled();
});

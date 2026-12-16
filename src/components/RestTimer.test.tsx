import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import RestTimer from './RestTimer.tsx'
import { chime } from '../lib/chime.ts'
import { cancelRestFor, getRest, restLength, startRest, stopRest } from '../lib/restTimer.ts'

vi.mock('../lib/chime.ts', () => ({ chime: vi.fn() }))

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  stopRest()
  vi.mocked(chime).mockClear()
})
afterEach(() => { act(() => stopRest()); vi.useRealTimers() })

describe('RestTimer', () => {
  it('shows nothing until a set starts a rest', () => {
    render(<RestTimer />)
    expect(screen.queryByRole('region', { name: 'Rest timer' })).not.toBeInTheDocument()
    act(() => startRest('squat', 'Back squat', 'd:squat:0'))
    expect(screen.getByRole('region', { name: 'Rest timer' })).toHaveTextContent('Rest · Back squat')
    expect(screen.getByRole('timer')).toHaveTextContent('1:30')
  })

  it('counts down, chimes at the end, then goes', () => {
    render(<RestTimer />)
    act(() => startRest('squat', 'Back squat', 'd:squat:0'))
    act(() => { vi.advanceTimersByTime(30_000) })
    expect(screen.getByRole('timer')).toHaveTextContent('1:00')
    expect(chime).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(56_000) })
    expect(chime).not.toHaveBeenCalled()
    // A pip for each of the last three seconds, once each.
    act(() => { vi.advanceTimersByTime(1_000) })
    expect(vi.mocked(chime).mock.calls).toEqual([['tick']])
    act(() => { vi.advanceTimersByTime(1_000) })
    act(() => { vi.advanceTimersByTime(1_000) })
    expect(vi.mocked(chime).mock.calls).toEqual([['tick'], ['tick'], ['tick']])
    act(() => { vi.advanceTimersByTime(1_000) })
    expect(screen.getByRole('status')).toHaveTextContent('Next set')
    expect(vi.mocked(chime).mock.calls).toEqual([['tick'], ['tick'], ['tick'], ['go']])
    act(() => { vi.advanceTimersByTime(7_000) })
    expect(screen.queryByRole('region', { name: 'Rest timer' })).not.toBeInTheDocument()
    expect(chime).toHaveBeenCalledTimes(4)
  })

  it('takes 15 s more or less, and remembers the length for that movement', () => {
    render(<RestTimer />)
    act(() => startRest('squat', 'Back squat', 'd:squat:0'))
    fireEvent.click(screen.getByRole('button', { name: '15 seconds more' }))
    fireEvent.click(screen.getByRole('button', { name: '15 seconds more' }))
    expect(screen.getByRole('timer')).toHaveTextContent('2:00')
    expect(restLength('squat')).toBe(120)
    expect(restLength('curl')).toBe(90)
    fireEvent.click(screen.getByRole('button', { name: 'Skip rest' }))
    expect(screen.queryByRole('region', { name: 'Rest timer' })).not.toBeInTheDocument()
    act(() => startRest('squat', 'Back squat', 'd:squat:1'))
    expect(screen.getByRole('timer')).toHaveTextContent('2:00')
    fireEvent.click(screen.getByRole('button', { name: '15 seconds less' }))
    expect(screen.getByRole('timer')).toHaveTextContent('1:45')
  })

  it('keeps time by the clock, so a phone that slept comes back to the right time', () => {
    act(() => startRest('squat', 'Back squat', 'd:squat:0'))
    vi.setSystemTime(Date.now() + 70_000)
    render(<RestTimer />)
    expect(screen.getByRole('timer')).toHaveTextContent('0:20')
  })

  it("doesn't chime on coming back long after the rest ended", () => {
    act(() => startRest('squat', 'Back squat', 'd:squat:0'))
    vi.setSystemTime(Date.now() + 5 * 60_000)
    render(<RestTimer />)
    expect(screen.queryByRole('region', { name: 'Rest timer' })).not.toBeInTheDocument()
    expect(chime).not.toHaveBeenCalled()
  })

  it('is taken back when the set that started it is unticked, and only that set', () => {
    startRest('squat', 'Back squat', 'd:squat:1')
    cancelRestFor('d:squat:0')
    expect(getRest()).not.toBeNull()
    cancelRestFor('d:squat:1')
    expect(getRest()).toBeNull()
  })
})

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useRoadmap } from '@/domain/roadmap/context';
import { useHouseholdStore } from '@/stores/household-store';
import { useDependentsStore } from '@/stores/dependents-store';
import { makeDependent, makeHousehold } from '../../factories';

describe('useRoadmap carries the household’s dependents (C061: the HSA cap the paycheck cards use)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T09:00:00'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('puts the dependents store on the context', () => {
    const kid = makeDependent({ id: 3 });
    useHouseholdStore.setState({ household: makeHousehold(), isLoading: false, error: null });
    useDependentsStore.setState({ dependents: [kid], isLoading: false, error: null });
    const { result } = renderHook(() => useRoadmap());
    expect(result.current?.dependents).toEqual([kid]);
  });
});

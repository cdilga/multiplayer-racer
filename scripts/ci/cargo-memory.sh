#!/usr/bin/env bash
# Source before Cargo builds. The 8 GiB TrueNAS jobs expose all host CPUs; Cargo's default parallelism can
# OOM-kill asupersync on a cold cache (9187 build, previously 5414/5495/5531 tests). Keep the existing test-lane
# setting for small containers in the web build too. Larger runners and explicit operator settings are unchanged.
jj_cargo_memory=$(cat /sys/fs/cgroup/memory.max 2>/dev/null || echo max)
if [[ $jj_cargo_memory =~ ^[0-9]+$ && $jj_cargo_memory -lt $((12 * 1024 * 1024 * 1024)) && -z ${CARGO_BUILD_JOBS:-} ]]; then
    export CARGO_BUILD_JOBS=4
    echo "cargo-memory: job memory $((jj_cargo_memory / 1024 / 1024)) MiB: CARGO_BUILD_JOBS=4" >&2
fi
unset jj_cargo_memory

# A compiler that crashes is the host, not the code: rerun that cargo command once, and say so. TrueNAS's runners had
# three in three jobs on 14 Dec 2026 (CI 30173 image: SIGSEGV in LLVM; 30225 build: `rustc interrupted by SIGSEGV` on
# jj-protocol, which took every browser slot with it; 30225 rust-test 3: an internal panic on asupersync), each on a
# crate that compiled in the same run elsewhere. A crash that the code causes happens again and still fails the job.
cargo() {
    local log rc=0
    log=$(mktemp)
    # stdout stays the caller's; stderr is copied to the log. The pipeline ends when tee has written all of it.
    (set -o pipefail; command cargo "$@" 2>&1 >&3 | tee "$log" >&2) 3>&1 || rc=$?
    if [[ $rc -ne 0 ]] && grep -qE 'rustc interrupted by SIG|the compiler unexpectedly panicked' "$log"; then
        echo "::warning::the compiler crashed on $(hostname) ($(grep -m1 -oE 'rustc interrupted by SIG[A-Z]+|the compiler unexpectedly panicked' "$log")); once more: cargo $*" >&2
        rc=0
        command cargo "$@" || rc=$?
    fi
    rm -f "$log"
    return $rc
}
export -f cargo

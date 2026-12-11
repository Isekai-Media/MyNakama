//! The daemon's process tree as one Windows job object, so nothing it starts outlives the app.
//!
//! The spawned daemon is assigned to a job created with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`; every
//! process it starts (the PTYs, the voice workers, their shells) joins the same job. Two ways out:
//! `terminate()` on a clean quit sweeps whatever the daemon's own shutdown left behind, and the OS
//! closing the job handle when the app dies (a crash, a forced kill, a log-off) kills the whole tree.
//! Raw kernel32 calls (no new crate). Off Windows the job is a no-op and the stdin pipe's EOF is the
//! only crash path.

use std::process::Child;

#[cfg(windows)]
mod ffi {
    pub type Handle = isize;
    pub type Bool = i32;

    pub const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x2000;
    /// `JOBOBJECTINFOCLASS::JobObjectExtendedLimitInformation`.
    pub const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION: i32 = 9;

    #[repr(C)]
    #[derive(Default)]
    pub struct BasicLimitInformation {
        pub per_process_user_time_limit: i64,
        pub per_job_user_time_limit: i64,
        pub limit_flags: u32,
        pub minimum_working_set_size: usize,
        pub maximum_working_set_size: usize,
        pub active_process_limit: u32,
        pub affinity: usize,
        pub priority_class: u32,
        pub scheduling_class: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    pub struct IoCounters {
        pub counts: [u64; 6],
    }

    #[repr(C)]
    #[derive(Default)]
    pub struct ExtendedLimitInformation {
        pub basic: BasicLimitInformation,
        pub io: IoCounters,
        pub process_memory_limit: usize,
        pub job_memory_limit: usize,
        pub peak_process_memory_used: usize,
        pub peak_job_memory_used: usize,
    }

    #[link(name = "kernel32")]
    extern "system" {
        pub fn CreateJobObjectW(attributes: *const core::ffi::c_void, name: *const u16) -> Handle;
        pub fn SetInformationJobObject(
            job: Handle,
            class: i32,
            info: *const core::ffi::c_void,
            length: u32,
        ) -> Bool;
        pub fn AssignProcessToJobObject(job: Handle, process: Handle) -> Bool;
        pub fn TerminateJobObject(job: Handle, exit_code: u32) -> Bool;
        pub fn CloseHandle(handle: Handle) -> Bool;
    }
}

/// The job holding the owned daemon's tree. Dropping it closes the handle, which kills the tree.
pub struct ProcessJob {
    #[cfg(windows)]
    handle: ffi::Handle,
}

// The handle is a kernel object reference; the job calls are thread-safe.
unsafe impl Send for ProcessJob {}

/// The exit code the job's processes get when the job is swept.
const SWEPT_EXIT_CODE: u32 = 1;

impl ProcessJob {
    /// A kill-on-close job holding `child` (and, from then on, everything `child` starts).
    #[cfg(windows)]
    pub fn adopt(child: &Child) -> Result<Self, String> {
        use std::os::windows::io::AsRawHandle;
        let handle = unsafe { ffi::CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if handle == 0 {
            return Err(format!("CreateJobObject failed: {}", std::io::Error::last_os_error()));
        }
        let job = Self { handle };
        let mut info = ffi::ExtendedLimitInformation::default();
        info.basic.limit_flags = ffi::JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let set = unsafe {
            ffi::SetInformationJobObject(
                job.handle,
                ffi::JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
                (&info as *const ffi::ExtendedLimitInformation).cast(),
                std::mem::size_of::<ffi::ExtendedLimitInformation>() as u32,
            )
        };
        if set == 0 {
            return Err(format!("SetInformationJobObject failed: {}", std::io::Error::last_os_error()));
        }
        let assigned =
            unsafe { ffi::AssignProcessToJobObject(job.handle, child.as_raw_handle() as ffi::Handle) };
        if assigned == 0 {
            return Err(format!("AssignProcessToJobObject failed: {}", std::io::Error::last_os_error()));
        }
        Ok(job)
    }

    #[cfg(not(windows))]
    pub fn adopt(_child: &Child) -> Result<Self, String> {
        Ok(Self {})
    }

    /// Kill every process still in the job (the daemon's own shutdown already ran, or timed out).
    pub fn terminate(&self) {
        #[cfg(windows)]
        unsafe {
            ffi::TerminateJobObject(self.handle, SWEPT_EXIT_CODE);
        }
    }
}

impl Drop for ProcessJob {
    fn drop(&mut self) {
        #[cfg(windows)]
        unsafe {
            ffi::CloseHandle(self.handle);
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::ffi::ExtendedLimitInformation;

    /// The struct must match `JOBOBJECT_EXTENDED_LIMIT_INFORMATION` byte for byte, or the limit is
    /// rejected (x64: 144 bytes).
    #[test]
    fn extended_limit_information_matches_the_win32_layout() {
        #[cfg(target_pointer_width = "64")]
        assert_eq!(std::mem::size_of::<ExtendedLimitInformation>(), 144);
        #[cfg(target_pointer_width = "32")]
        assert_eq!(std::mem::size_of::<ExtendedLimitInformation>(), 112);
    }
}

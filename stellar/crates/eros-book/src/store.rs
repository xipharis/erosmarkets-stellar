//! Random access to a table of fixed-size records. Tests use a `Vec` or an array; the contract
//! uses ledger-entry pages that load on first use and are written back only when changed, so an
//! action touches the storage it needs and nothing else.

use core::ops::IndexMut;

pub trait Store<T>: IndexMut<usize, Output = T> {
    fn len(&self) -> usize;
    fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

impl<T> Store<T> for alloc::vec::Vec<T> {
    fn len(&self) -> usize {
        self.as_slice().len()
    }
}

impl<T, const N: usize> Store<T> for [T; N] {
    fn len(&self) -> usize {
        N
    }
}

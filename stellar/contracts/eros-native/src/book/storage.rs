//! Sparse order and price-level pages. The book sees an indexed slab while
//! the ledger stores only pages actually used by this market and outcome.
use super::*;
use alloc::{boxed::Box, vec::Vec};
use bytemuck::Pod;
use core::{
    cell::OnceCell,
    ops::{Index, IndexMut},
};
use eros_book::{BookHeader, Level, Store, LEVELS};
use soroban_sdk::Bytes;

const PER_PAGE: usize = 16;
const SLOTS: usize = 16_384; // includes slot zero, the null order

#[derive(Default)]
struct Page<T> {
    data: OnceCell<Box<[T; PER_PAGE]>>,
    dirty: bool,
}

struct Pages<'a, T> {
    e: &'a Env,
    mid: &'a Id,
    yes: bool,
    table: u32,
    len: usize,
    pages: Vec<Page<T>>,
}

impl<'a, T: Pod + Default> Pages<'a, T> {
    fn new(e: &'a Env, mid: &'a Id, yes: bool, table: u32, len: usize) -> Self {
        let pages = (0..len.div_ceil(PER_PAGE))
            .map(|_| Page::default())
            .collect();
        Self {
            e,
            mid,
            yes,
            table,
            len,
            pages,
        }
    }
    fn key(&self, page: usize) -> Key {
        Key::Page(
            self.mid.clone(),
            self.yes,
            self.table,
            u32::try_from(page).unwrap(),
        )
    }
    fn page(&self, i: usize) -> &[T; PER_PAGE] {
        self.pages[i].data.get_or_init(|| {
            let mut records = Box::new([T::default(); PER_PAGE]);
            if let Some(b) = get::<Bytes>(self.e, &self.key(i)) {
                b.copy_into_slice(bytemuck::cast_slice_mut(&mut records[..]));
            }
            records
        })
    }
    fn save(&self) {
        for (i, p) in self.pages.iter().enumerate().filter(|(_, p)| p.dirty) {
            let bytes = bytemuck::cast_slice(&p.data.get().unwrap()[..]);
            put(self.e, &self.key(i), &Bytes::from_slice(self.e, bytes));
        }
    }
}

impl<T: Pod + Default> Index<usize> for Pages<'_, T> {
    type Output = T;
    fn index(&self, i: usize) -> &T {
        assert!(i < self.len);
        &self.page(i / PER_PAGE)[i % PER_PAGE]
    }
}
impl<T: Pod + Default> IndexMut<usize> for Pages<'_, T> {
    fn index_mut(&mut self, i: usize) -> &mut T {
        assert!(i < self.len);
        let p = i / PER_PAGE;
        self.page(p);
        let page = &mut self.pages[p];
        page.dirty = true;
        &mut page.data.get_mut().unwrap()[i % PER_PAGE]
    }
}
impl<T: Pod + Default> Store<T> for Pages<'_, T> {
    fn len(&self) -> usize {
        self.len
    }
}

pub(super) fn run<R>(
    e: &Env,
    mid: &Id,
    yes: bool,
    f: impl FnOnce(&mut Book<'_>) -> Res<R>,
) -> Res<R> {
    let k = Key::Head(mid.clone(), yes);
    let mut head = BookHeader::default();
    if let Some(data) = get::<Bytes>(e, &k) {
        data.copy_into_slice(bytemuck::bytes_of_mut(&mut head));
    }
    let old = head;
    let mut levels = Pages::<[Level; 2]>::new(e, mid, yes, 0, LEVELS);
    let mut orders = Pages::<Order>::new(e, mid, yes, 1, SLOTS);
    let r = f(&mut Book::new(&mut head, &mut levels, &mut orders))?;
    if head != old {
        put(e, &k, &Bytes::from_slice(e, bytemuck::bytes_of(&head)));
    }
    levels.save();
    orders.save();
    Ok(r)
}

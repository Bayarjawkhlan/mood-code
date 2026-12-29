use serde::{Deserialize, Serialize};

// Small enough to go out within one send's deadline on a weak mobile connection.
pub const MAX_FILE_PIECE_BYTES: u32 = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct DatabaseTable {
    pub name: String,
    pub columns: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct DatabaseQuery {
    pub table: String,
    pub offset: u32,
    pub limit: u32,
    pub search: String,
    #[serde(default)]
    pub sort_column: Option<String>,
    #[serde(default)]
    pub is_descending: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct DatabaseRows {
    pub rows: Vec<Vec<Option<String>>>,
    pub has_more: bool,
    // None when counting takes too long.
    #[serde(default)]
    pub total: Option<u64>,
}

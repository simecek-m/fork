//! Commit search for the command palette: by ID prefix or message text,
//! case- and diacritics-insensitive. Cancellable, so it can run in the
//! background on large repositories while the user keeps typing.

use git2::{Repository, Sort};

use crate::model::{ListCommit, RepoRefs};
use crate::repo::{push_all, short};

/// Lower case without diacritics, for matching ("Žluťoučký" → "zlutoucky").
pub fn fold(s: &str) -> String {
    s.chars().flat_map(|c| fold_char(c).to_lowercase()).collect()
}

fn fold_char(c: char) -> char {
    match c {
        'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' | 'ā' | 'ă' | 'ą' => 'a',
        'Á' | 'À' | 'Â' | 'Ä' | 'Ã' | 'Å' | 'Ā' | 'Ă' | 'Ą' => 'A',
        'č' | 'ć' | 'ç' => 'c',
        'Č' | 'Ć' | 'Ç' => 'C',
        'ď' | 'đ' => 'd',
        'Ď' | 'Đ' => 'D',
        'é' | 'è' | 'ê' | 'ë' | 'ě' | 'ē' | 'ę' => 'e',
        'É' | 'È' | 'Ê' | 'Ë' | 'Ě' | 'Ē' | 'Ę' => 'E',
        'í' | 'ì' | 'î' | 'ï' | 'ī' => 'i',
        'Í' | 'Ì' | 'Î' | 'Ï' | 'Ī' => 'I',
        'ľ' | 'ĺ' | 'ł' => 'l',
        'Ľ' | 'Ĺ' | 'Ł' => 'L',
        'ň' | 'ń' | 'ñ' => 'n',
        'Ň' | 'Ń' | 'Ñ' => 'N',
        'ó' | 'ò' | 'ô' | 'ö' | 'õ' | 'ø' | 'ō' | 'ő' => 'o',
        'Ó' | 'Ò' | 'Ô' | 'Ö' | 'Õ' | 'Ø' | 'Ō' | 'Ő' => 'O',
        'ř' | 'ŕ' => 'r',
        'Ř' | 'Ŕ' => 'R',
        'š' | 'ś' | 'ş' => 's',
        'Š' | 'Ś' | 'Ş' => 'S',
        'ť' | 'ţ' => 't',
        'Ť' | 'Ţ' => 'T',
        'ú' | 'ù' | 'û' | 'ü' | 'ů' | 'ū' | 'ű' => 'u',
        'Ú' | 'Ù' | 'Û' | 'Ü' | 'Ů' | 'Ū' | 'Ű' => 'U',
        'ý' | 'ÿ' => 'y',
        'Ý' | 'Ÿ' => 'Y',
        'ž' | 'ź' | 'ż' => 'z',
        'Ž' | 'Ź' | 'Ż' => 'Z',
        _ => c,
    }
}

/// Up to `limit` commits (newest first) whose ID starts with `query` (hex) or
/// whose message contains it. Queries shorter than 2 characters find nothing.
pub fn find_commits(repo: &Repository, refs: &RepoRefs, query: &str, limit: usize, cancel: &dyn Fn() -> bool) -> Result<Vec<ListCommit>, git2::Error> {
    let q = fold(query.trim());
    if q.chars().count() < 2 || limit == 0 {
        return Ok(Vec::new());
    }
    let hex = q.chars().all(|c| c.is_ascii_hexdigit());
    let mut walk = repo.revwalk()?;
    walk.set_sorting(Sort::TIME)?;
    push_all(&mut walk, refs)?;
    let mut out = Vec::new();
    for (n, oid) in walk.enumerate() {
        if n % 512 == 0 && cancel() {
            break;
        }
        let oid = oid?;
        let by_id = hex && oid.to_string().starts_with(&q);
        let c = repo.find_commit(oid)?;
        if by_id || fold(&String::from_utf8_lossy(c.message_bytes())).contains(&q) {
            out.push(ListCommit {
                id: oid.to_string(),
                short: short(&oid),
                subject: c.summary().unwrap_or("").to_string(),
                time: c.author().when().seconds(),
            });
            if out.len() >= limit {
                break;
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds_czech_diacritics() {
        assert_eq!(fold("Příliš žluťoučký kůň ÚPĚL"), "prilis zlutoucky kun upel");
    }
}

//! Project suspension is an explicit routing setting, independent of resource use.
use std::collections::HashSet;
use std::sync::{LazyLock, RwLock};
use orbit_common::routes::Routes;

static PAUSED: LazyLock<RwLock<HashSet<String>>> = LazyLock::new(Default::default);

pub fn set_table(routes: &Routes) {
    let next = routes.projects.iter().filter(|(_, config)| config.paused).map(|(project, _)| project.clone()).collect();
    *PAUSED.write().unwrap() = next;
}

pub fn paused(project: &str) -> Option<&'static str> {
    PAUSED.read().unwrap().contains(project).then_some("manual")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_manually_paused_projects_are_blocked() {
        let mut routes = Routes::default();
        routes.projects.entry("pause-probe".into()).or_default().paused = true;
        routes.projects.entry("active-probe".into()).or_default();
        set_table(&routes);
        assert_eq!(paused("pause-probe"), Some("manual"));
        assert_eq!(paused("active-probe"), None);
        routes.projects.get_mut("pause-probe").unwrap().paused = false;
        set_table(&routes);
        assert_eq!(paused("pause-probe"), None);
    }
}

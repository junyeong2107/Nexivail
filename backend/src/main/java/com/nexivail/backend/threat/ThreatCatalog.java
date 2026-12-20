package com.nexivail.backend.threat;

import java.util.Optional;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ThreatCatalog {
    private final ThreatSourceRepository sources;

    ThreatCatalog(ThreatSourceRepository sources) {
        this.sources = sources;
    }

    @Transactional(readOnly = true)
    public Optional<String> sourceName(String slug) {
        return sources.findBySlug(slug).map(ThreatSource::name);
    }
}

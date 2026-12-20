package com.nexivail.backend.threat;

import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

interface ThreatSourceRepository extends JpaRepository<ThreatSource, Long> {
    Optional<ThreatSource> findBySlug(String slug);
}
